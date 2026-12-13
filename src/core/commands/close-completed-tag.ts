import * as vscode from 'vscode';
import { isPaired, whenSettled } from '../providers/auto-rename-tag';
import { findPartner, scanCottonTags } from '../tag-scanner';

/**
 * Runs after a tag completion has replaced the name of an existing opening tag,
 * and gives that tag a closing only if it turns out to need one.
 *
 * Whether the tag already has a partner cannot be decided when the list is
 * requested: the name is often half-deleted then (`<c-atoms.`, not a valid name,
 * so no pairing can see it), auto-rename may still be bringing the closing in
 * step, and the list lives on while the user keeps typing. So the completion
 * item only replaces the name, auto-rename renames the partner as it does for
 * any other name change, and this decides afterwards, on the document as it
 * is: a clear partner, or a pair auto-rename is still tracking, means the
 * rename is done; otherwise the tag is new and gets an empty `</c-NAME>`.
 *
 * Internal: attached to completion items, not contributed to any menu.
 */
export async function closeCompletedTag(uri: string, tag: string): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.uri.toString() !== uri) { return; }
    const document = editor.document;
    await whenSettled(document);

    // The completion leaves the cursor right after the name it wrote.
    const cursor = document.offsetAt(editor.selection.active);
    const tokens = scanCottonTags(document.getText());
    const i = tokens.findIndex((t) => t.nameEnd === cursor && t.name === tag);
    const token = tokens[i];
    // Gone, retyped or self-closing (`<c-icon />`, `<c-vars>`): nothing to close.
    if (!token || token.kind !== 'open') { return; }
    if (findPartner(tokens, i) || isPaired(document, token.nameStart)) { return; }

    // Scanned and edited in the same tick: the offsets are the document's own.
    await editor.edit(
        (b) => b.insert(document.positionAt(token.end), `</c-${tag}>`),
        { undoStopBefore: false, undoStopAfter: false },
    );
}
