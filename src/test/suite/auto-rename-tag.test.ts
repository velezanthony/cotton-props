import * as assert from 'assert';
import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { focusEditor } from './focus-helpers';
import { waitForIncludes, waitForQuiet, waitForText } from './wait-helpers';

// ── Helpers ──

function fixturePath(relativePath: string): string {
    return path.join(vscode.workspace.workspaceFolders![0].uri.fsPath, relativePath);
}

// ── Auto Rename Tag ──
// Each document keeps a snapshot of its text before the last edit, and a rename
// is synced only if the edited tag had a clear partner in that snapshot. These
// first two tests drive it through a file on disk; the pairing rules come next.

suite('AutoRenameTag', () => {

    const fixture = 'pages/auto-rename-test.html';
    let originalContent: string;

    suiteSetup(() => {
        originalContent = fs.readFileSync(fixturePath(fixture), 'utf-8');
    });

    suiteTeardown(() => {
        fs.writeFileSync(fixturePath(fixture), originalContent, 'utf-8');
    });

    test('editing a tag does not affect unrelated tags', async function () {
        this.timeout(10000);

        fs.writeFileSync(fixturePath(fixture), originalContent, 'utf-8');
        const uri = vscode.Uri.file(fixturePath(fixture));
        const doc = await vscode.workspace.openTextDocument(uri);
        const editor = await vscode.window.showTextDocument(doc);

        const text = editor.document.getText();
        const alertClose = text.indexOf('</c-atoms.alert>');
        assert.ok(alertClose !== -1, 'Should find alert closing tag');

        const nameStart = editor.document.positionAt(alertClose + 2);
        const nameEnd = editor.document.positionAt(alertClose + 2 + 'c-atoms.alert'.length);

        await editor.edit(b => b.replace(new vscode.Range(nameStart, nameEnd), 'c-atoms.callout'));
        // Nothing should happen to the other tags: wait for the document to go quiet.
        await waitForQuiet(editor.document);

        const updated = editor.document.getText();
        assert.ok(updated.includes('<c-atoms.button'), 'Button opening tag should be preserved');
        assert.ok(updated.includes('</c-atoms.button>'), 'Button closing tag should be preserved');
        assert.ok(updated.includes('<c-atoms.badge'), 'Badge tag should be preserved');
    });

    test('bulk edit on closing tag syncs opening tag', async function () {
        this.timeout(10000);

        const content = '<c-atoms.badge>text</c-atoms.badge>\n';
        fs.writeFileSync(fixturePath(fixture), content, 'utf-8');
        // Close previous editor so VS Code re-reads from disk
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
        await new Promise(r => setTimeout(r, 300));

        const uri = vscode.Uri.file(fixturePath(fixture));
        const doc = await vscode.workspace.openTextDocument(uri);
        const editor = await vscode.window.showTextDocument(doc);
        await new Promise(r => setTimeout(r, 500));

        // Replace closing tag name: c-atoms.badge → c-atoms.icon
        const text = editor.document.getText();
        const closeStart = text.indexOf('</c-atoms.badge>') + 2;
        assert.ok(closeStart > 1, `Should find closing badge tag. Text: ${text}`);
        const nameStart = editor.document.positionAt(closeStart);
        const nameEnd = editor.document.positionAt(closeStart + 'c-atoms.badge'.length);

        await editor.edit(b => b.replace(new vscode.Range(nameStart, nameEnd), 'c-atoms.icon'));
        await waitForIncludes(
            editor.document,
            '<c-atoms.icon',
            `Opening tag should sync to icon. Got:\n${editor.document.getText()}`,
        );
    });
});

// ── Pairing rules: what auto-rename does ────────────────────────────────────
//
// Rule: if the pair was CLEAR before the edit, a renamed name is copied to its
// partner; if it was not, nothing but the edited name changes. "Before the
// edit" is a snapshot of the previous document state — the edited text alone
// cannot say whether the pair was clear, because the edit may be what broke it.
//
// These run on untitled documents so each test starts from exactly its own text.

suite('AutoRenameTag: pairing rules', () => {

    /** Pause between simulated keystrokes. It paces the input; it is not a wait for the result. */
    const STEP = 150;
    const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

    // VS Code's own HTML support closes a tag when `>` is typed, which would add
    // a `</c-button>` the tests did not ask for. It is not what is under test.
    let autoClosing: boolean | undefined;
    suiteSetup(async () => {
        const html = vscode.workspace.getConfiguration('html');
        autoClosing = html.inspect<boolean>('autoClosingTags')?.globalValue;
        await html.update('autoClosingTags', false, vscode.ConfigurationTarget.Global);
    });
    suiteTeardown(async () => {
        await vscode.workspace.getConfiguration('html')
            .update('autoClosingTags', autoClosing, vscode.ConfigurationTarget.Global);
    });

    teardown(async () => {
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    });

    async function open(content: string): Promise<vscode.TextEditor> {
        const doc = await vscode.workspace.openTextDocument({ content, language: 'html' });
        const editor = await vscode.window.showTextDocument(doc);
        // Let the extension take its snapshot of the untouched document.
        await sleep(300);
        return editor;
    }

    function range(editor: vscode.TextEditor, offset: number, length: number): vscode.Range {
        return new vscode.Range(editor.document.positionAt(offset), editor.document.positionAt(offset + length));
    }

    /** Offset of the `n`-th (0-based) occurrence of `needle`. */
    function at(editor: vscode.TextEditor, needle: string, n = 0): number {
        let i = -1;
        for (let k = 0; k <= n; k++) {
            i = editor.document.getText().indexOf(needle, i + 1);
            assert.ok(i !== -1, `could not find occurrence ${n} of ${JSON.stringify(needle)}`);
        }
        return i;
    }

    /** Replace `length` characters at `offset` the way typing does: no undo stop after. */
    async function type(editor: vscode.TextEditor, offset: number, length: number, text: string): Promise<void> {
        await editor.edit(
            b => b.replace(range(editor, offset, length), text),
            { undoStopBefore: true, undoStopAfter: false },
        );
    }

    /** What a paste does to the document: replace a range, with an undo stop on each side. */
    async function paste(editor: vscode.TextEditor, offset: number, length: number, text: string): Promise<void> {
        await editor.edit(b => b.replace(range(editor, offset, length), text), { undoStopBefore: true, undoStopAfter: true });
    }

    /** Rename and wait for the partner to follow: for expectations that the text BECOMES something. */
    async function renameTo(editor: vscode.TextEditor, offset: number, length: number, text: string, expected: string): Promise<void> {
        await type(editor, offset, length, text);
        await waitForText(editor.document, expected);
    }

    /** Rename and wait for the document to go quiet: for expectations that nothing else changes. */
    async function rename(editor: vscode.TextEditor, offset: number, length: number, text: string): Promise<string> {
        await type(editor, offset, length, text);
        await waitForQuiet(editor.document);
        return editor.document.getText();
    }

    // ── The pair stays in step ──

    test('H1: renaming the opening renames the closing', async function () {
        this.timeout(10000);
        const editor = await open('<c-card>Hola</c-card>');
        await renameTo(editor, 3, 4, 'panel', '<c-panel>Hola</c-panel>');
    });

    test('H1: it stays in step letter by letter, typing and deleting', async function () {
        this.timeout(15000);
        const editor = await open('<c-card>Hola</c-card>');

        await type(editor, 7, 0, 'x');
        await waitForText(editor.document, '<c-cardx>Hola</c-cardx>');
        await type(editor, 8, 0, 'y');
        await waitForText(editor.document, '<c-cardxy>Hola</c-cardxy>');
        await type(editor, 8, 1, '');
        await waitForText(editor.document, '<c-cardx>Hola</c-cardx>');
        await type(editor, 7, 1, '');
        await waitForText(editor.document, '<c-card>Hola</c-card>');
    });

    test('H2: renaming the closing renames the opening', async function () {
        this.timeout(10000);
        const editor = await open('<c-card>Hola</c-card>');
        await renameTo(editor, at(editor, '</c-card>') + 4, 4, 'panel', '<c-panel>Hola</c-panel>');
    });

    test('H2b: only the two names change — attributes, content and nested tags do not', async function () {
        this.timeout(10000);
        const editor = await open('<c-button variant="primary">Guardar <c-icon name="ok" /></c-button>');
        await renameTo(
            editor, 3, 'button'.length, 'link',
            '<c-link variant="primary">Guardar <c-icon name="ok" /></c-link>',
        );
    });

    test('H2b: a nested tag with the same name keeps its own pair', async function () {
        this.timeout(10000);
        const editor = await open('<c-box><c-box>x</c-box></c-box>');
        await renameTo(editor, 3, 3, 'row', '<c-row><c-box>x</c-box></c-row>');
    });

    test('I1: deleting the whole name and typing another keeps the pair in step', async function () {
        this.timeout(20000);
        const editor = await open('<c-card>Hola</c-card>');
        // Backspace down to `<c->`, which is not a tag, then type the new name.
        for (let offset = 6; offset >= 3; offset--) {
            await type(editor, offset, 1, ''); await sleep(STEP);
        }
        let offset = 3;
        for (const ch of 'panel') {
            await type(editor, offset++, 0, ch); await sleep(STEP);
        }
        await waitForText(editor.document, '<c-panel>Hola</c-panel>');
    });

    test('I1: a held Backspace keeps the closing in step on its own', async function () {
        this.timeout(20000);
        const start = '<c-molecules.card variant="underline" size="md">\n'
            + '  <c-atoms.badge>a</c-atoms.badge>\n'
            + '</c-molecules.card>';
        const editor = await open(start);
        const end = editor.document.positionAt('<c-molecules.card'.length);
        editor.selection = new vscode.Selection(end, end);
        // Every deletion is sent before the sync of the one before it has
        // landed, the way a key held down arrives.
        await focusEditor(editor);
        const presses: Thenable<unknown>[] = [];
        for (let i = 0; i < 'card'.length; i++) { presses.push(vscode.commands.executeCommand('deleteLeft')); }
        await Promise.all(presses);
        await waitForText(editor.document, start.replace(/molecules\.card/g, 'molecules.'));
    });

    // ── Typing a new tag is not renaming ──

    test('D1: a tag being typed inside a pair does not touch the closing', async function () {
        this.timeout(15000);
        const editor = await open('<c-card>\n  \n</c-card>');
        let offset = at(editor, '  \n') + 2;
        for (const ch of '<c-b') {
            await type(editor, offset++, 0, ch);
            await sleep(STEP);
        }
        await waitForQuiet(editor.document);
        assert.strictEqual(editor.document.getText(), '<c-card>\n  <c-b\n</c-card>');
    });

    test('D1: …even with more markup after the insertion point', async function () {
        this.timeout(15000);
        // A later `>` (here the <p>) used to be read as the end of the half-typed
        // tag, which put the parent's closing "inside" it and renamed it.
        const editor = await open('<c-card>\n  \n  <p>x</p>\n</c-card>');
        let offset = at(editor, '  \n') + 2;
        for (const ch of '<c-b') {
            await type(editor, offset++, 0, ch);
            await sleep(STEP);
        }
        await waitForQuiet(editor.document);
        assert.strictEqual(editor.document.getText(), '<c-card>\n  <c-b\n  <p>x</p>\n</c-card>');
    });

    test('H3: finishing a new tag by hand leaves the parent closing intact', async function () {
        this.timeout(15000);
        const editor = await open('<c-card>\n  \n</c-card>');
        let offset = at(editor, '  \n') + 2;
        for (const ch of '<c-button>') {
            await type(editor, offset++, 0, ch);
            await sleep(STEP);
        }
        await waitForQuiet(editor.document);
        assert.strictEqual(editor.document.getText(), '<c-card>\n  <c-button>\n</c-card>');
    });

    // ── No clear pair: only the edited name changes ──

    test('D2: renaming an orphan opening does not touch the closing of its parent', async function () {
        this.timeout(10000);
        const editor = await open('<c-card>\n  <c-button>\n</c-card>');
        assert.strictEqual(
            await rename(editor, at(editor, 'button'), 'button'.length, 'link'),
            '<c-card>\n  <c-link>\n</c-card>',
        );
    });

    test('D3: renaming an unclosed opening has nothing to sync', async function () {
        this.timeout(10000);
        const editor = await open('<c-card>texto');
        assert.strictEqual(await rename(editor, 3, 4, 'panel'), '<c-panel>texto');
    });

    test('D4: renaming an orphan closing has nothing to sync', async function () {
        this.timeout(10000);
        const editor = await open('texto</c-card>');
        assert.strictEqual(await rename(editor, at(editor, 'card'), 4, 'panel'), 'texto</c-panel>');
    });

    test('H4: renaming an orphan in the middle leaves the parent pair alone', async function () {
        this.timeout(10000);
        const editor = await open('<c-card><c-row></c-card>');
        assert.strictEqual(
            await rename(editor, at(editor, 'row'), 3, 'col'),
            '<c-card><c-col></c-card>',
        );
    });

    test('H4: crossed tags — renaming one does not drag the other', async function () {
        this.timeout(10000);
        const editor = await open('<c-a><c-b></c-a></c-b>');
        assert.strictEqual(
            await rename(editor, at(editor, 'b'), 1, 'x'),
            '<c-a><c-x></c-a></c-b>',
        );
    });

    test('E2: a parent pair with an orphan inside still renames normally', async function () {
        this.timeout(10000);
        const editor = await open('<c-card><c-row></c-card>');
        await renameTo(editor, 3, 4, 'panel', '<c-panel><c-row></c-panel>');
    });

    test('H9: names that already disagreed before the edit stay independent', async function () {
        this.timeout(10000);
        // Not a pair at all (a ≠ b): renaming a must not rewrite </c-b>.
        const editor = await open('<c-a>x</c-b>');
        assert.strictEqual(await rename(editor, 3, 1, 'c'), '<c-c>x</c-b>');
    });

    test('H9: a pair split by a Django branch is not a pair, whatever the names', async function () {
        this.timeout(10000);
        const editor = await open('{% if a %}<c-x>{% endif %}…</c-x>');
        assert.strictEqual(
            await rename(editor, at(editor, '<c-x>') + 3, 1, 'y'),
            '{% if a %}<c-y>{% endif %}…</c-x>',
        );
    });

    // ── Other ways of changing a name ──

    test('H5: pasting over the name renames the pair', async function () {
        this.timeout(10000);
        const editor = await open('<c-card>Hola</c-card>');
        // A paste reaches the document as one replacement of the selection, which
        // is what this makes. The paste command itself reads the OS clipboard,
        // which a headless test host does not reliably share with the extension.
        await paste(editor, 3, 4, 'panel');
        await waitForText(editor.document, '<c-panel>Hola</c-panel>');
    });

    test('H5: pasting a whole block that brings its own tags touches nothing else', async function () {
        this.timeout(10000);
        const editor = await open('<c-card>\n  \n</c-card>');
        await paste(editor, at(editor, '  \n') + 2, 0, '<c-badge>Ok</c-badge><c-x>1</c-y>');
        await waitForQuiet(editor.document);
        assert.strictEqual(
            editor.document.getText(),
            '<c-card>\n  <c-badge>Ok</c-badge><c-x>1</c-y>\n</c-card>',
        );
    });

    test('H5: undo and redo never trigger a rename of their own', async function () {
        this.timeout(15000);
        const editor = await open('<c-card>Hola</c-card>');
        await renameTo(editor, 3, 4, 'panel', '<c-panel>Hola</c-panel>');

        await focusEditor(editor);
        await vscode.commands.executeCommand('undo');
        await waitForText(editor.document, '<c-card>Hola</c-card>');

        await focusEditor(editor);
        await vscode.commands.executeCommand('redo');
        await waitForText(editor.document, '<c-panel>Hola</c-panel>');
    });

    test('H5: an undo that beats the sync leaves nothing for it to apply', async function () {
        this.timeout(15000);
        const editor = await open('<c-card>Hola</c-card>');
        // Not awaiting the keystroke lets the undo reach the document while the
        // sync of the closing is still queued, which is what a quick Ctrl+Z does.
        // Focus goes first: focusing between the keystroke and the undo would
        // give the sync the time this test is about.
        await focusEditor(editor);
        const typing = type(editor, 3, 4, 'panel');
        const undoing = vscode.commands.executeCommand('undo');
        await Promise.all([typing, undoing]);
        // The sync must NOT apply, so there is nothing to wait for but silence.
        await waitForQuiet(editor.document);
        assert.strictEqual(editor.document.getText(), '<c-card>Hola</c-card>');
    });

    test('H6: one undo reverts the edit and its sync together', async function () {
        this.timeout(15000);
        const editor = await open('<c-card>Hola</c-card>');
        await renameTo(editor, 3, 4, 'panel', '<c-panel>Hola</c-panel>');

        await focusEditor(editor);
        await vscode.commands.executeCommand('undo');
        await waitForText(editor.document, '<c-card>Hola</c-card>');
    });

    test('H7: dropping the c- prefix does not sync, and leaves a closing orphan', async function () {
        this.timeout(10000);
        const editor = await open('<c-card>Hola</c-card>');
        assert.strictEqual(await rename(editor, 1, 'c-card'.length, 'div'), '<div>Hola</c-card>');
    });

    test('H8: each cursor is treated on its own', async function () {
        this.timeout(10000);
        const editor = await open('<c-card>1</c-card>\n<c-card>2</c-card>');
        const first = at(editor, 'card', 0);
        const second = at(editor, 'card', 2);
        await editor.edit(
            b => {
                b.replace(range(editor, first, 4), 'panel');
                b.replace(range(editor, second, 4), 'panel');
            },
            { undoStopBefore: true, undoStopAfter: false },
        );
        await waitForText(editor.document, '<c-panel>1</c-panel>\n<c-panel>2</c-panel>');
    });
});
