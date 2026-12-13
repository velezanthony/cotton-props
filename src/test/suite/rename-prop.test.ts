import * as assert from 'assert';
import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { CottonRenameProvider } from '../../core/providers/rename-prop';
import { UsageIndex } from '../../core/usage-index';

// ── Helpers ──

function fixturePath(relativePath: string): string {
    return path.join(vscode.workspace.workspaceFolders![0].uri.fsPath, relativePath);
}

const COMPONENT = 'templates/cotton/test/rename-target.html';
const USAGE = 'pages/rename-usage.html';

let originalComponent: string;
let originalUsage: string;

async function getRenameEdits(relativePath: string, position: vscode.Position, newName: string): Promise<vscode.WorkspaceEdit | undefined> {
    const uri = vscode.Uri.file(fixturePath(relativePath));
    const doc = await vscode.workspace.openTextDocument(uri);
    await vscode.window.showTextDocument(doc);
    await new Promise(r => setTimeout(r, 500));

    return vscode.commands.executeCommand<vscode.WorkspaceEdit>(
        'vscode.executeDocumentRenameProvider',
        uri,
        position,
        newName,
    );
}

function getEditsForFile(edit: vscode.WorkspaceEdit, relativePath: string): vscode.TextEdit[] {
    const uri = vscode.Uri.file(fixturePath(relativePath));
    return edit.get(uri);
}

// ── Tests ──

suite('Rename Prop', () => {

    suiteSetup(() => {
        originalComponent = fs.readFileSync(fixturePath(COMPONENT), 'utf-8');
        originalUsage = fs.readFileSync(fixturePath(USAGE), 'utf-8');
    });

    suiteTeardown(() => {
        fs.writeFileSync(fixturePath(COMPONENT), originalComponent, 'utf-8');
        fs.writeFileSync(fixturePath(USAGE), originalUsage, 'utf-8');
    });

    test('prepareRename works on @prop name', async function () {
        this.timeout(10000);
        const uri = vscode.Uri.file(fixturePath(COMPONENT));
        const doc = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(doc);
        await new Promise(r => setTimeout(r, 500));

        // Line 0: {# @prop variant:select... #}
        // "variant" starts after "@prop "
        const result = await vscode.commands.executeCommand<vscode.Range | { range: vscode.Range; placeholder: string }>(
            'vscode.prepareRename',
            uri,
            new vscode.Position(0, 12), // inside "variant"
        );
        assert.ok(result, 'prepareRename should succeed on @prop name');
        const placeholder = (result as { placeholder: string }).placeholder;
        assert.strictEqual(placeholder, 'variant', 'Placeholder should be the prop name');
    });

    test('rename variant → theme updates @prop annotation', async function () {
        this.timeout(15000);
        // Line 0: {# @prop variant:select... → cursor on "variant"
        const edit = await getRenameEdits(COMPONENT, new vscode.Position(0, 12), 'theme');
        assert.ok(edit, 'Should return a WorkspaceEdit');

        const componentEdits = getEditsForFile(edit!, COMPONENT);
        assert.ok(componentEdits.length > 0, 'Should have edits in component file');

        // Check @prop annotation was updated
        const propEdit = componentEdits.find(e => e.newText === 'theme');
        assert.ok(propEdit, 'Should have edit changing variant to theme in @prop');
    });

    test('rename variant → theme updates <c-vars> attribute', async function () {
        this.timeout(15000);
        const edit = await getRenameEdits(COMPONENT, new vscode.Position(0, 12), 'theme');
        assert.ok(edit);

        const componentEdits = getEditsForFile(edit!, COMPONENT);
        // c-vars has variant="primary" — should be renamed
        const cVarsEdits = componentEdits.filter(e => e.newText === 'theme');
        assert.ok(cVarsEdits.length >= 2, `Should update both @prop and c-vars, got ${cVarsEdits.length} edits`);
    });

    test('rename variant → theme updates template body', async function () {
        this.timeout(15000);
        const edit = await getRenameEdits(COMPONENT, new vscode.Position(0, 12), 'theme');
        assert.ok(edit);

        const componentEdits = getEditsForFile(edit!, COMPONENT);
        // Template body has {{ variant }} — should become {{ theme }}
        const bodyEdits = componentEdits.filter(e => e.newText === 'theme');
        // @prop + c-vars + body = at least 3
        assert.ok(bodyEdits.length >= 3, `Should update @prop, c-vars, and body — got ${bodyEdits.length}`);
    });

    test('rename variant → theme updates usage files', async function () {
        this.timeout(15000);
        const edit = await getRenameEdits(COMPONENT, new vscode.Position(0, 12), 'theme');
        assert.ok(edit);

        const usageEdits = getEditsForFile(edit!, USAGE);
        assert.ok(usageEdits.length > 0, 'Should have edits in usage file');

        // rename-usage.html has variant="primary" and variant="secondary"
        const themeEdits = usageEdits.filter(e => e.newText === 'theme');
        assert.ok(themeEdits.length >= 2, `Should update both usages, got ${themeEdits.length}`);
    });

    test('rename kebab prop full-width → is-wide handles snake_case in body', async function () {
        this.timeout(15000);
        // Line 1: {# @prop full-width:boolean... #}  → cursor on "full-width"
        const edit = await getRenameEdits(COMPONENT, new vscode.Position(1, 12), 'is-wide');
        assert.ok(edit);

        const componentEdits = getEditsForFile(edit!, COMPONENT);
        // Template body has full_width (snake) — should become is_wide
        const snakeEdit = componentEdits.find(e => e.newText === 'is_wide');
        assert.ok(snakeEdit, 'Should rename snake_case full_width → is_wide in template body');

        // c-vars has full-width — should become is-wide
        const kebabEdit = componentEdits.find(e => e.newText === 'is-wide');
        assert.ok(kebabEdit, 'Should rename kebab-case full-width → is-wide in c-vars');
    });

    test('rename dynamic prop :count → :total preserves : prefix in usages', async function () {
        this.timeout(15000);
        // Line 2: {# @prop :count:number... #}  → cursor on "count"
        const edit = await getRenameEdits(COMPONENT, new vscode.Position(2, 13), 'total');
        assert.ok(edit);

        const usageEdits = getEditsForFile(edit!, USAGE);
        // rename-usage.html has :count="5" — only "count" should change, : stays
        const totalEdits = usageEdits.filter(e => e.newText === 'total');
        assert.ok(totalEdits.length >= 1, 'Should rename count → total in usage (: prefix preserved by not touching it)');
    });

    test('prepareRename returns undefined for non-cotton (usage) files', async function () {
        this.timeout(10000);
        // Call OUR provider directly — the `vscode.prepareRename` COMMAND
        // aggregates every rename provider (incl. the built-in HTML one, which
        // would happily rename the `variant` attribute), so it can't validate
        // our gate. The provider short-circuits on `!isCottonFile`.
        const uri = vscode.Uri.file(fixturePath(USAGE)); // pages/… → not under templates/cotton
        const doc = await vscode.workspace.openTextDocument(uri);
        const index = new UsageIndex();
        await index.ready;
        const provider = new CottonRenameProvider(index);

        const result = await provider.prepareRename(doc, new vscode.Position(0, 25));
        assert.strictEqual(result, undefined, 'our provider must refuse rename on a non-cotton file');
    });
});

// ── Scanner-backed lookups ──

/** Where the cursor goes in a test template. Not a character any template here
 *  uses, so stripping it cannot eat real content. */
const CURSOR = '‸';

/** An index that reports `files` as the only usages, so the rename reads
 *  exactly the usage text a test wrote and nothing from the workspace. */
function fakeIndex(files: string[]): UsageIndex {
    return { ready: Promise.resolve(), getFilePaths: () => files } as unknown as UsageIndex;
}

/** `text` with `edits` applied back to front, after checking they do not
 *  overlap: VS Code refuses a workspace edit whose ranges overlap. */
function applyEdits(doc: vscode.TextDocument, edits: vscode.TextEdit[]): string {
    const spans = edits
        .map(e => ({ start: doc.offsetAt(e.range.start), end: doc.offsetAt(e.range.end), text: e.newText }))
        .sort((a, b) => b.start - a.start);
    for (let i = 1; i < spans.length; i++) {
        assert.ok(spans[i].end <= spans[i - 1].start, `overlapping edits at ${spans[i].start} and ${spans[i - 1].start}`);
    }
    let out = doc.getText();
    for (const s of spans) { out = out.substring(0, s.start) + s.text + out.substring(s.end); }
    return out;
}

interface RenameResult {
    component: string;
    usage: string;
}

/**
 * Renames the prop under `CURSOR` in the component `probe.card` to `newName`
 * and returns both files as they would read afterwards.
 *
 * The files live outside the workspace, in a fresh directory per call: the
 * workspace fixtures and every other suite's indexes stay untouched, and an
 * already-open document can never hand back the text of an earlier call.
 */
async function renameProbe(component: string, newName: string, usage = ''): Promise<RenameResult | undefined> {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cotton-rename-prop-'));
    try {
        const componentFile = path.join(root, 'templates', 'cotton', 'probe', 'card.html');
        const usageFile = path.join(root, 'pages', 'usage.html');
        fs.mkdirSync(path.dirname(componentFile), { recursive: true });
        fs.mkdirSync(path.dirname(usageFile), { recursive: true });
        const offset = component.indexOf(CURSOR);
        assert.ok(offset !== -1, 'the component needs a cursor');
        fs.writeFileSync(componentFile, component.replace(CURSOR, ''), 'utf-8');
        fs.writeFileSync(usageFile, usage, 'utf-8');

        const componentDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(componentFile));
        const usageDoc = await vscode.workspace.openTextDocument(vscode.Uri.file(usageFile));
        const provider = new CottonRenameProvider(fakeIndex([usageFile]));
        const edit = await provider.provideRenameEdits(componentDoc, componentDoc.positionAt(offset), newName);
        if (!edit) { return undefined; }
        return {
            component: applyEdits(componentDoc, edit.get(componentDoc.uri)),
            usage: applyEdits(usageDoc, edit.get(usageDoc.uri)),
        };
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
}

/** What `prepareRename` offers at `CURSOR` in the component `probe.card`. */
async function prepareProbe(component: string): Promise<string | undefined> {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cotton-rename-prop-'));
    try {
        const componentFile = path.join(root, 'templates', 'cotton', 'probe', 'card.html');
        fs.mkdirSync(path.dirname(componentFile), { recursive: true });
        fs.writeFileSync(componentFile, component.replace(CURSOR, ''), 'utf-8');
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(componentFile));
        const provider = new CottonRenameProvider(fakeIndex([]));
        const result = await provider.prepareRename(doc, doc.positionAt(component.indexOf(CURSOR)));
        return result?.placeholder;
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
}

/** A component whose `size` prop is renamed from its annotation, so only the
 *  usage side is under test. */
const SIZE_COMPONENT = '{# @prop si‸ze:text #}\n<c-vars size="md" />\n<p>{{ size }}</p>';
const SIZE_RENAMED = '{# @prop scale:text #}\n<c-vars scale="md" />\n<p>{{ scale }}</p>';

suite('Rename Prop — declaration and usages as the scanner reads them', () => {

    test('a > inside a c-vars value does not hide the props after it', async function () {
        this.timeout(10000);
        const result = await renameProbe(
            '<c-vars x-data="{ ok: a > b }" full-wi‸dth />\n<p>{{ full_width }}</p>',
            'is-wide',
        );
        assert.ok(result, 'the rename should run');
        assert.strictEqual(result!.component, '<c-vars x-data="{ ok: a > b }" is-wide />\n<p>{{ is_wide }}</p>');
    });

    test('a > inside a usage value does not hide the props after it', async function () {
        this.timeout(10000);
        const result = await renameProbe(SIZE_COMPONENT, 'scale', '<c-probe.card x-data="{ ok: a > b }" size="sm" />');
        assert.ok(result);
        assert.strictEqual(result!.component, SIZE_RENAMED);
        assert.strictEqual(result!.usage, '<c-probe.card x-data="{ ok: a > b }" scale="sm" />');
    });

    test('a commented-out c-vars before the real one is left alone', async function () {
        this.timeout(10000);
        const result = await renameProbe(
            '{# <c-vars size="sm"> #}\n<c-vars si‸ze="md" />\n<p>{{ size }}</p>',
            'scale',
        );
        assert.ok(result);
        assert.strictEqual(result!.component, '{# <c-vars size="sm"> #}\n<c-vars scale="md" />\n<p>{{ scale }}</p>');
    });

    test('a prop in a commented-out c-vars is not offered for rename', async function () {
        this.timeout(10000);
        const placeholder = await prepareProbe('<!-- <c-vars si‸ze="sm"> -->\n<c-vars size="md" />');
        assert.strictEqual(placeholder, undefined);
    });

    test('a prop of a multi-line c-vars is offered and renamed', async function () {
        this.timeout(10000);
        const component = '<c-vars\n    variant="primary"\n    si‸ze="md"\n/>\n<p>{{ size }}</p>';
        assert.strictEqual(await prepareProbe(component), 'size');
        const result = await renameProbe(component, 'scale');
        assert.ok(result, 'the rename should run');
        assert.strictEqual(result!.component, '<c-vars\n    variant="primary"\n    scale="md"\n/>\n<p>{{ scale }}</p>');
    });

    test('a word inside a c-vars value is not renamed', async function () {
        this.timeout(10000);
        const result = await renameProbe('<c-vars label="pick a size here" si‸ze="md" />', 'scale');
        assert.ok(result);
        assert.strictEqual(result!.component, '<c-vars label="pick a size here" scale="md" />');
    });

    test('a commented-out usage before the real one is left alone', async function () {
        this.timeout(10000);
        const usage = '<!-- <c-probe.card size="sm" /> -->\n{# <c-probe.card size="sm" /> #}\n<c-probe.card size="md" />';
        const result = await renameProbe(SIZE_COMPONENT, 'scale', usage);
        assert.ok(result);
        assert.strictEqual(
            result!.usage,
            '<!-- <c-probe.card size="sm" /> -->\n{# <c-probe.card size="sm" /> #}\n<c-probe.card scale="md" />',
        );
    });

    test('a usage inside <script>, an attribute value or prose is not rewritten', async function () {
        this.timeout(10000);
        const usage = [
            `<script>const t = '<c-probe.card size="sm" />';</script>`,
            `<div title='<c-probe.card size="sm" />'>Set size on c-probe.card size="sm".</div>`,
            '<c-probe.card size="md" />',
        ].join('\n');
        const result = await renameProbe(SIZE_COMPONENT, 'scale', usage);
        assert.ok(result);
        assert.strictEqual(result!.usage, usage.replace('<c-probe.card size="md" />', '<c-probe.card scale="md" />'));
    });

    test('another component whose name starts the same is not a usage', async function () {
        this.timeout(10000);
        const usage = '<c-probe.cardx size="sm" />\n<c-probe.card.inner size="sm" />\n<c-probe.card size="md" />';
        const result = await renameProbe(SIZE_COMPONENT, 'scale', usage);
        assert.ok(result);
        assert.strictEqual(result!.usage, '<c-probe.cardx size="sm" />\n<c-probe.card.inner size="sm" />\n<c-probe.card scale="md" />');
    });

    test('a multi-line usage is renamed', async function () {
        this.timeout(10000);
        const result = await renameProbe(SIZE_COMPONENT, 'scale', '<c-probe.card\n    title="t"\n    size="md"\n>body</c-probe.card>');
        assert.ok(result);
        assert.strictEqual(result!.usage, '<c-probe.card\n    title="t"\n    scale="md"\n>body</c-probe.card>');
    });

    test('both the static and the dynamic form are renamed, the colon kept', async function () {
        this.timeout(10000);
        const result = await renameProbe(SIZE_COMPONENT, 'scale', '<c-probe.card size="md" />\n<c-probe.card :size="chosen" />');
        assert.ok(result);
        assert.strictEqual(result!.usage, '<c-probe.card scale="md" />\n<c-probe.card :scale="chosen" />');
    });

    test('another attribute ending in the name, or a value holding it, is left alone', async function () {
        this.timeout(10000);
        const usage = '<c-probe.card data-size="x" label="any size works" ::size="s" size="md" />';
        const result = await renameProbe(SIZE_COMPONENT, 'scale', usage);
        assert.ok(result);
        assert.strictEqual(result!.usage, '<c-probe.card data-size="x" label="any size works" ::size="s" scale="md" />');
    });
});

suite('Rename Prop — the template variable inside Django syntax only', () => {

    test('a class name, prose and another component\'s attribute keep the old word', async function () {
        this.timeout(10000);
        const body = '<div class="text-size-lg"><p>Choose a size</p>{{ size }}{% if size == "lg" %}x{% endif %}<c-icon size="sm" /></div>';
        const result = await renameProbe(`{# @prop si‸ze:text #}\n<c-vars size="md" />\n${body}`, 'tamano');
        assert.ok(result, 'the rename should run');
        assert.strictEqual(
            result!.component,
            '{# @prop tamano:text #}\n<c-vars tamano="md" />\n'
            + '<div class="text-size-lg"><p>Choose a size</p>{{ tamano }}{% if tamano == "lg" %}x{% endif %}<c-icon size="sm" /></div>',
        );
    });

    test('filters, attribute access and bound values follow the identifier rules', async function () {
        this.timeout(10000);
        const result = await renameProbe(
            '<c-vars si‸ze="md" />\n{{ size|default:"md" }}{{ size.label }}{{ obj.size }}{{ sizes }}{% with s=size %}{{ s }}{% endwith %}',
            'tamano',
        );
        assert.ok(result);
        assert.strictEqual(
            result!.component,
            '<c-vars tamano="md" />\n{{ tamano|default:"md" }}{{ tamano.label }}{{ obj.size }}{{ sizes }}{% with s=tamano %}{{ s }}{% endwith %}',
        );
    });

    test('a comment, script or style mentioning the variable is left alone', async function () {
        this.timeout(10000);
        const body = '<!-- {{ size }} -->{# {{ size }} #}<script>let s = "{{ size }}";</script><style>.a{}</style>{{ size }}';
        const result = await renameProbe(`<c-vars si‸ze="md" />\n${body}`, 'tamano');
        assert.ok(result);
        assert.strictEqual(result!.component, `<c-vars tamano="md" />\n${body.replace(/\{\{ size \}\}$/, '{{ tamano }}')}`);
    });

    test('an annotation written after the declaration is renamed once, its description kept', async function () {
        this.timeout(10000);
        const result = await renameProbe('<c-vars si‸ze="md" />\n{# @prop size:text The size of the card #}\n<p>{{ size }}</p>', 'tamano');
        assert.ok(result, 'the rename should run');
        assert.strictEqual(result!.component, '<c-vars tamano="md" />\n{# @prop tamano:text The size of the card #}\n<p>{{ tamano }}</p>');
    });
});
