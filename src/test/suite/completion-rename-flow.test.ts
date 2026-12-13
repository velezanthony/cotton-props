import * as vscode from 'vscode';
import { focusEditor } from './focus-helpers';
import { waitForText } from './wait-helpers';

// The real editor, end to end: Backspace through a tag name, let the suggest
// widget come back on its own (the extension re-triggers it on deletion), pick a
// different component and accept it. Two features take part, auto-rename and
// tag completion, and what matters is the document they leave together: one
// opening, one closing, both with the new name.

suite('Tag completion over a tag being renamed (real suggest widget)', () => {

    const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
    // The suggest widget exposes no state a test can read, so the time it needs to
    // fill after the deletions can only be waited out. What follows the accept is
    // checked on the document itself.
    const WIDGET_FILL = 800;

    // The widget remembers recent picks by default, which would make the
    // selected item depend on the tests that ran before.
    let suggestSelection: string | undefined;
    suiteSetup(async () => {
        const editor = vscode.workspace.getConfiguration('editor');
        suggestSelection = editor.inspect<string>('suggestSelection')?.globalValue;
        await editor.update('suggestSelection', 'first', vscode.ConfigurationTarget.Global);
    });
    suiteTeardown(async () => {
        await vscode.workspace.getConfiguration('editor')
            .update('suggestSelection', suggestSelection, vscode.ConfigurationTarget.Global);
    });

    teardown(async () => {
        await vscode.commands.executeCommand('hideSuggestWidget');
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    });

    const START = '<c-molecules.card variant="underline" size="md">\n'
        + '  <c-atoms.badge>a</c-atoms.badge>\n'
        + '  <c-atoms.badge>b</c-atoms.badge>\n'
        + '</c-molecules.card>';
    const END = START.replace(/molecules\.card/g, 'molecules.sidebar');
    const NAME_END = '<c-molecules.card'.length;

    async function open(content: string): Promise<vscode.TextEditor> {
        const doc = await vscode.workspace.openTextDocument({ content, language: 'html' });
        const editor = await vscode.window.showTextDocument(doc);
        await sleep(300);
        const pos = doc.positionAt(NAME_END);
        editor.selection = new vscode.Selection(pos, pos);
        return editor;
    }

    /** Backspace `count` times, waiting for the editor between key presses. */
    async function backspace(editor: vscode.TextEditor, count: number, gap: number): Promise<void> {
        await focusEditor(editor);
        for (let i = 0; i < count; i++) {
            await vscode.commands.executeCommand('deleteLeft');
            await sleep(gap);
        }
    }

    /** A held Backspace: every deletion is sent before auto-rename has landed
     *  the sync for the one before it. */
    async function holdBackspace(editor: vscode.TextEditor, count: number): Promise<void> {
        await focusEditor(editor);
        const presses: Thenable<unknown>[] = [];
        for (let i = 0; i < count; i++) { presses.push(vscode.commands.executeCommand('deleteLeft')); }
        await Promise.all(presses);
    }

    /** Moves the widget's selection down `steps` items and accepts it, as Tab does. */
    async function pick(steps: number): Promise<void> {
        // Let the widget that the deletions re-opened fill first.
        await sleep(WIDGET_FILL);
        for (let i = 0; i < steps; i++) { await vscode.commands.executeCommand('selectNextSuggestion'); }
        await vscode.commands.executeCommand('acceptSelectedSuggestion');
    }

    // The list after `<c-molecules.`: card, input-group, paginator, sidebar.
    const SIDEBAR = 3;

    test('one Backspace at a time, then another component: one closing, renamed, nothing inserted', async function () {
        this.timeout(20000);
        const editor = await open(START);
        await backspace(editor, 'card'.length, 150);
        await pick(SIDEBAR);
        await waitForText(editor.document, END);
    });

    test('a held Backspace, then another component: one closing, renamed, nothing inserted', async function () {
        this.timeout(20000);
        const editor = await open(START);
        await holdBackspace(editor, 'card'.length);
        await pick(SIDEBAR);
        await waitForText(editor.document, END);
    });

    test('a tag with no partner gets one empty closing, and the parent is left alone', async function () {
        this.timeout(20000);
        const doc = await vscode.workspace.openTextDocument({
            content: '<c-molecules.card>\n  <c-atoms.ba>\n</c-molecules.card>', language: 'html',
        });
        const editor = await vscode.window.showTextDocument(doc);
        await sleep(300);
        const pos = doc.positionAt(doc.getText().indexOf('atoms.ba') + 'atoms.ba'.length);
        editor.selection = new vscode.Selection(pos, pos);
        await focusEditor(editor);
        await vscode.commands.executeCommand('editor.action.triggerSuggest');
        // badge is the only component starting with `ba`.
        await pick(0);
        await waitForText(doc, '<c-molecules.card>\n  <c-atoms.badge></c-atoms.badge>\n</c-molecules.card>');
    });
});
