import * as vscode from 'vscode';
import { BUILTIN_COMPLETIONS, EXTENSION_NAME } from '../constants';
import { scanComponents, getCachedProps } from '../scanner';
import { formatPropSummary } from '../formatting';
import { isInsideAttributeValue } from '../helpers';
import { findPartner, findTagEnd, scanCottonTags } from '../tag-scanner';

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

            // Rename only when the tag being completed has a clear partner, found
            // by exact name through the same pairing auto-rename uses.
            // A `>` after the name proves nothing: `<c-butto|>` inside a card is a
            // new tag, and the only closing in sight belongs to the card.
            // Otherwise create. Pairing is textual, so a misspelled or unknown name
            // still renames as long as its closing is spelled the same.
            let partnerNameRange: vscode.Range | undefined;
            // Where an existing opening tag ends: its `>` is reused, never duplicated.
            let existingTagEnd: ReturnType<typeof findTagEnd>;
            if (isAngle) {
                const fullText = document.getText();
                const nameStart = document.offsetAt(replaceStart) + '<c-'.length;
                const nameEnd = document.offsetAt(replaceEnd);
                const tokens = scanCottonTags(fullText);
                const idx = tokens.findIndex(t => t.kind === 'open' && t.nameStart === nameStart && t.nameEnd === nameEnd);
                const partner = idx === -1 ? undefined : findPartner(tokens, idx);
                if (partner) {
                    partnerNameRange = new vscode.Range(
                        document.positionAt(partner.nameStart),
                        document.positionAt(partner.nameEnd),
                    );
                }
                existingTagEnd = findTagEnd(fullText, nameEnd);
            }
            const rename = partnerNameRange !== undefined;
            const gtPosition = existingTagEnd ? document.positionAt(existingTagEnd.gt + 1) : undefined;

            // Create over an existing `>` keeps the author's attributes and only
            // adds the closing after it. A self-closing tag has none to add.
            const closingAfterTag = (tag: string): vscode.TextEdit[] =>
                gtPosition && !existingTagEnd!.selfClosing
                    ? [vscode.TextEdit.insert(gtPosition, `</c-${tag}>`)]
                    : [];
            const edits = (tag: string, selfClosingBuiltin = false): vscode.TextEdit[] | undefined => {
                if (rename) { return [vscode.TextEdit.replace(partnerNameRange!, tag)]; }
                if (selfClosingBuiltin) { return undefined; }
                const added = closingAfterTag(tag);
                return added.length ? added : undefined;
            };

            const items: vscode.CompletionItem[] = [];

            for (const b of BUILTIN_COMPLETIONS) {
                if (partial && !b.tag.toLowerCase().startsWith(partial)) { continue; }
                const item = new vscode.CompletionItem(
                    { label: `${prefix}${b.tag}`, description: `${EXTENSION_NAME} built-in` },
                    vscode.CompletionItemKind.Keyword
                );
                item.insertText = rename || gtPosition
                    ? `${prefix}${b.tag}`
                    : new vscode.SnippetString(b.snippet);
                item.additionalTextEdits = edits(b.tag, b.snippet.endsWith('/>'));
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
                item.insertText = rename || gtPosition
                    ? `<c-${c.tag}`
                    : new vscode.SnippetString(`<c-${c.tag}$1>$0</c-${c.tag}>`);
                item.additionalTextEdits = edits(c.tag);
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
