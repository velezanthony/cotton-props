import * as vscode from 'vscode';

/**
 * Gives `editor` keyboard focus before a command that acts on "the focused
 * editor" (`undo`, `redo`, `deleteLeft`, the suggest widget).
 *
 * Those commands go to whatever text input holds focus, and being the active
 * editor does not mean holding it: the search box, the chat view, a find widget
 * or another editor can keep focus while this one is still active. The command
 * then lands there, the test document does not change, and the test fails for a
 * reason that has nothing to do with the code under test.
 */
export async function focusEditor(editor: vscode.TextEditor): Promise<void> {
    await vscode.window.showTextDocument(editor.document, {
        viewColumn: editor.viewColumn,
        preserveFocus: false,
    });
}
