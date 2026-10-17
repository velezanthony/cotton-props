import * as vscode from 'vscode';
import { BUILTIN_COMPLETIONS, COMMANDS, EXTENSION_NAME } from '../constants';
import { scanComponents, getCachedProps } from '../scanner';
import { formatPropSummary } from '../formatting';
import { isInsideAttributeValue } from '../helpers';
import { findTagEnd } from '../tag-scanner';

export class TagCompletionProvider implements vscode.CompletionItemProvider {
    provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] | undefined {
        try {
            const linePrefix = document.lineAt(position).text.substring(0, position.character);

            // A literal `<c` typed inside an open `attr="..."` value must not open
            // the tag list — that nests `<c-tag` snippets inside the quote.
            // `is="..."` targets are served by IsValueCompletionProvider instead.
            if (isInsideAttributeValue(linePrefix)) { return undefined; }

            const angleMatch = linePrefix.match(/<(c[-\w.]*)$/);
            const bareMatch = linePrefix.match(/(?:^|[\s])c([-\w.]*)$/);
            if (!angleMatch && !bareMatch) { return undefined; }

            const isAngle = !!angleMatch;
            const typed = isAngle ? angleMatch[1] : 'c' + (bareMatch![1] || '');
            const fullMatch = isAngle ? '<' + angleMatch[1] : typed;

            // Don't match inside another tag's attributes
            if (!isAngle) {
                const lastOpen = linePrefix.lastIndexOf('<');
                const lastClose = linePrefix.lastIndexOf('>');
                if (lastOpen > lastClose) { return undefined; }
            }

            const dashIdx = typed.indexOf('-');
            const partial = dashIdx >= 0 ? typed.substring(dashIdx + 1).toLowerCase() : '';
            const prefix = isAngle ? '<c-' : 'c-';

            // Consume any remaining word chars after cursor (mid-word completion)
            const lineAfter = document.lineAt(position).text.substring(position.character);
            const rightMatch = lineAfter.match(/^[\w.-]*/);
            const rightExtra = rightMatch ? rightMatch[0].length : 0;

            const replaceStart = new vscode.Position(position.line, position.character - fullMatch.length);
            const replaceEnd = new vscode.Position(position.line, position.character + rightExtra);
            const replaceRange = new vscode.Range(replaceStart, replaceEnd);

            // Over an existing opening tag (its `>` already written) the item
            // replaces the NAME and nothing else, and leaves the rest to run once
            // it is in: auto-rename renames the partner, as for any other name
            // change, and `closeCompletedTag` adds a closing only if the tag has
            // none. Deciding rename-or-create here would be deciding too early:
            // the list is requested while the name is half-deleted (`<c-atoms.`
            // is not a valid name, so no pairing can see it), while auto-rename
            // may still be bringing the closing in step, and VS Code keeps
            // filtering this same list as the user types.
            // Without a `>` the tag is being written from scratch: the snippet
            // writes the whole empty pair at once.
            const existingTag = isAngle && findTagEnd(document.getText(), document.offsetAt(replaceEnd)) !== undefined;
            const closeAfter = (tag: string): vscode.Command => ({
                title: 'Close the completed tag',
                command: COMMANDS.CLOSE_COMPLETED_TAG,
                arguments: [document.uri.toString(), tag],
            });

            const items: vscode.CompletionItem[] = [];

            for (const b of BUILTIN_COMPLETIONS) {
                if (partial && !b.tag.toLowerCase().startsWith(partial)) { continue; }
                const item = new vscode.CompletionItem(
                    { label: `${prefix}${b.tag}`, description: `${EXTENSION_NAME} built-in` },
                    vscode.CompletionItemKind.Keyword
                );
                if (existingTag) {
                    item.insertText = `${prefix}${b.tag}`;
                    item.command = closeAfter(b.tag);
                } else {
                    item.insertText = new vscode.SnippetString(b.snippet);
                }
                item.range = replaceRange;
                item.filterText = `${prefix}${b.tag}`;
                item.sortText = `0_${b.tag}`;
                item.documentation = new vscode.MarkdownString(b.doc);
                items.push(item);
            }

            for (const c of scanComponents()) {
                if (partial && !c.tag.toLowerCase().startsWith(partial)) { continue; }
                const item = new vscode.CompletionItem(
                    { label: `${prefix}${c.tag}`, description: EXTENSION_NAME },
                    vscode.CompletionItemKind.Module
                );
                if (existingTag) {
                    item.insertText = `<c-${c.tag}`;
                    item.command = closeAfter(c.tag);
                } else {
                    item.insertText = new vscode.SnippetString(`<c-${c.tag}$1>$0</c-${c.tag}>`);
                }
                item.range = replaceRange;
                item.filterText = `${prefix}${c.tag}`;
                item.sortText = `1_${c.tag}`;

                const props = getCachedProps(c.filePath);
                if (props.length) {
                    const sections = props.map(p => formatPropSummary(p));
                    item.documentation = new vscode.MarkdownString(`**c-${c.tag}**\n\n${sections.join('\n\n')}`);
                }
                items.push(item);
            }

            return items;
        } catch (err) {
            console.error('[Cotton] Tag completion error:', err);
            return undefined;
        }
    }
}
