import * as assert from 'assert';
import * as vscode from 'vscode';
import { waitForQuiet } from './wait-helpers';

// Tag completion has two outcomes when a component is chosen with Tab:
//   rename — the tag already exists: change its name and its partner's, nothing else;
//   create — it does not: write `<c-NAME></c-NAME>`, empty.
//
// The mode used to be decided by whether a `>` followed the cursor, and the
// closing tag was found without looking at names. `<c-butto|>` inside a card
// therefore "renamed" the card's own closing tag. The rule now: rename ONLY
// when the tag has a clear partner; otherwise create. Which one it is gets
// decided after the name is in, not when the list is requested: the item only
// replaces the name, auto-rename renames the partner, and the item's command
// closes the tag if it still has no partner. The completion never writes
// content between the tags — it cannot know what a component takes.

suite('Tag completion: rename or create', () => {

    teardown(async () => {
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    });

    function labelOf(item: vscode.CompletionItem): string {
        return typeof item.label === 'string' ? item.label : item.label.label;
    }

    const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

    /** A snippet as the plain text the editor would end up with. */
    function plain(insert: string | vscode.SnippetString | undefined, fallback: string): string {
        if (insert === undefined) { return fallback; }
        const raw = typeof insert === 'string' ? insert : insert.value;
        return raw
            .replace(/\$\{\d+:([^}]*)\}/g, '$1')
            .replace(/\$\{\d+\}|\$\d+/g, '');
    }

    /**
     * Opens `marked` (the cursor is the `|`), asks for completions the way the
     * editor does, picks `tag`, and returns the document text after accepting it
     * the way Tab does: the item's edit, with the cursor left after it, then the
     * item's command, then whatever auto-rename does with the change.
     */
    async function accept(marked: string, tag: string): Promise<string> {
        const cursor = marked.indexOf('|');
        assert.ok(cursor !== -1, 'the test text needs a | cursor marker');
        const content = marked.replace('|', '');

        const doc = await vscode.workspace.openTextDocument({ content, language: 'html' });
        const editor = await vscode.window.showTextDocument(doc);
        // Let auto-rename take its snapshot of the untouched document.
        await sleep(300);

        const list = await vscode.commands.executeCommand<vscode.CompletionList>(
            'vscode.executeCompletionItemProvider', doc.uri, doc.positionAt(cursor), '<',
        );
        const item = list.items.find(i => labelOf(i) === `<c-${tag}`);
        assert.ok(item, `expected a completion for c-${tag}; got ${list.items.map(labelOf).filter(l => l.includes('c-')).slice(0, 8)}`);
        assert.strictEqual(item!.additionalTextEdits, undefined, 'the item edits nothing but the name');

        const raw = item!.range as vscode.Range | { inserting: vscode.Range; replacing: vscode.Range };
        const range = raw instanceof vscode.Range ? raw : raw.replacing;
        const text = plain(item!.insertText, labelOf(item!));
        const start = doc.offsetAt(range.start);
        await editor.edit(b => b.replace(range, text), { undoStopBefore: true, undoStopAfter: false });
        const end = doc.positionAt(start + text.length);
        editor.selection = new vscode.Selection(end, end);

        if (item!.command) {
            await vscode.commands.executeCommand(item!.command.command, ...(item!.command.arguments ?? []));
        }
        // Several outcomes here are "nothing else changes", which cannot be polled for.
        await waitForQuiet(doc);
        return doc.getText();
    }

    test('H2c: finishing a half-renamed tag with Tab renames both names', async function () {
        this.timeout(15000);
        // Auto-rename has already kept the closing in step with each letter.
        assert.strictEqual(
            await accept('<c-atoms.butto|>Guardar</c-atoms.butto>', 'atoms.button'),
            '<c-atoms.button>Guardar</c-atoms.button>',
        );
    });

    test('H13: with a clear partner the completion renames and touches nothing else', async function () {
        this.timeout(15000);
        assert.strictEqual(
            await accept('<c-molecules.card><c-atoms.ba|>x</c-atoms.ba></c-molecules.card>', 'atoms.badge'),
            '<c-molecules.card><c-atoms.badge>x</c-atoms.badge></c-molecules.card>',
        );
    });

    test('H14: without a clear partner it creates an empty pair and leaves the parent alone', async function () {
        this.timeout(15000);
        assert.strictEqual(
            await accept('<c-molecules.card>\n  <c-atoms.butto|>\n</c-molecules.card>', 'atoms.button'),
            '<c-molecules.card>\n  <c-atoms.button></c-atoms.button>\n</c-molecules.card>',
        );
    });

    test('D2: an opening with no closing at all gets one — reusing the existing >', async function () {
        this.timeout(15000);
        assert.strictEqual(
            await accept('<c-atoms.butto|>', 'atoms.button'),
            '<c-atoms.button></c-atoms.button>',
        );
    });

    test('D3: an unclosed opening at the end of the document: create, and the text stays outside', async function () {
        this.timeout(15000);
        assert.strictEqual(
            await accept('<c-atoms.ba|>texto', 'atoms.badge'),
            '<c-atoms.badge></c-atoms.badge>texto',
        );
    });

    test('D1: a new tag typed without a > is created empty inside its parent', async function () {
        this.timeout(15000);
        assert.strictEqual(
            await accept('<c-molecules.card>\n  <p>texto</p>\n  <c-atoms.butto|\n</c-molecules.card>', 'atoms.button'),
            '<c-molecules.card>\n  <p>texto</p>\n  <c-atoms.button></c-atoms.button>\n</c-molecules.card>',
        );
    });

    test('H14: crossed tags are not a clear partner either — create, do not rename', async function () {
        this.timeout(15000);
        assert.strictEqual(
            await accept('<c-a><c-atoms.butto|></c-a></c-atoms.butto>', 'atoms.button'),
            '<c-a><c-atoms.button></c-atoms.button></c-a></c-atoms.butto>',
        );
    });

    test('I18: attributes after the cursor with a clear partner: rename, attributes stay', async function () {
        this.timeout(15000);
        assert.strictEqual(
            await accept('<c-atoms.butto| size="lg">x</c-atoms.butto>', 'atoms.button'),
            '<c-atoms.button size="lg">x</c-atoms.button>',
        );
    });

    test('I18: attributes after the cursor without a partner: create, attributes kept', async function () {
        this.timeout(15000);
        assert.strictEqual(
            await accept('<c-molecules.card>\n  <c-atoms.butto| size="lg">\n</c-molecules.card>', 'atoms.button'),
            '<c-molecules.card>\n  <c-atoms.button size="lg"></c-atoms.button>\n</c-molecules.card>',
        );
    });

    test('H14: a built-in follows the same rule: no partner, empty pair, parent untouched', async function () {
        this.timeout(15000);
        assert.strictEqual(
            await accept('<c-molecules.card>\n  <c-slo|>\n</c-molecules.card>', 'slot'),
            '<c-molecules.card>\n  <c-slot></c-slot>\n</c-molecules.card>',
        );
    });
});
