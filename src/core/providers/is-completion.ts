import * as vscode from 'vscode';
import { BUILTIN, EXTENSION_NAME } from '../constants';
import { scanComponents, getCachedProps } from '../scanner';
import { formatPropSummary } from '../formatting';
import { findValueAtOffset } from '../tag-scanner';

/**
 * Suggests component tag names inside `<c-component is="...">`.
 *
 * Only the static-string form `is="..."` is supported — `:is="..."` takes a
 * Django expression where literal completion would be misleading. We also
 * stop suggesting once the user types a `{{`/`{%` interpolation, since the
 * remainder is not a literal target.
 */
export class IsValueCompletionProvider implements vscode.CompletionItemProvider {
    provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] | undefined {
        const ctx = findIsValueContext(document, position);
        if (!ctx) { return undefined; }

        const replaceRange = new vscode.Range(
            position.translate(0, -ctx.partial.length),
            position,
        );

        const items: vscode.CompletionItem[] = [];
        for (const c of scanComponents()) {
            if (ctx.partial && !c.tag.toLowerCase().startsWith(ctx.partial.toLowerCase())) { continue; }
            const item = new vscode.CompletionItem(
                { label: c.tag, description: `${EXTENSION_NAME} (is target)` },
                vscode.CompletionItemKind.Module,
            );
            item.insertText = c.tag;
            item.range = replaceRange;
            item.filterText = c.tag;
            item.sortText = `0_${c.tag}`;

            const props = getCachedProps(c.filePath);
            if (props.length) {
                const sections = props.map(p => formatPropSummary(p));
                item.documentation = new vscode.MarkdownString(`**c-${c.tag}**\n\n${sections.join('\n\n')}`);
            }
            items.push(item);
        }
        return items;
    }
}

interface IsValueContext {
    /** What the user has typed inside the quotes, up to the cursor. */
    partial: string;
}

export function findIsValueContext(
    document: vscode.TextDocument,
    position: vscode.Position,
): IsValueContext | undefined {
    const found = findValueAtOffset(document.getText(), document.offsetAt(position));
    // Only the literal `is="..."`: `:is` is an expression.
    if (found?.tag !== BUILTIN.COMPONENT || found.attribute !== 'is') { return undefined; }
    // Past a `{{`/`{%` the rest is not a literal target.
    if (/\{\{|\{%/.test(found.partial)) { return undefined; }
    return { partial: found.partial };
}
