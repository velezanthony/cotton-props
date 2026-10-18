import * as vscode from 'vscode';
import { isCottonFile, filePathToTag } from '../scanner';
import { toSnake, toKebab } from '../naming';
import { escapeRegex } from '../regex';
import { findCVars, findTagEnd, findTagUsages, scanTagAttributes } from '../tag-scanner';
import type { TagAttribute } from '../tag-scanner';
import type { UsageIndex } from '../usage-index';

interface PropAtPosition {
    name: string;       // canonical kebab-case name
    isDynamic: boolean; // had : prefix
    range: vscode.Range;
}

export class CottonRenameProvider implements vscode.RenameProvider {
    constructor(private usageIndex: UsageIndex) {}

    prepareRename(document: vscode.TextDocument, position: vscode.Position): vscode.ProviderResult<{ range: vscode.Range; placeholder: string }> {
        if (!isCottonFile(document.uri)) { return undefined; }

        const prop = this.findPropAtPosition(document, position);
        if (!prop) { return undefined; }

        return { range: prop.range, placeholder: prop.name };
    }

    async provideRenameEdits(document: vscode.TextDocument, position: vscode.Position, newName: string): Promise<vscode.WorkspaceEdit | undefined> {
        if (!isCottonFile(document.uri)) { return undefined; }

        const prop = this.findPropAtPosition(document, position);
        if (!prop) { return undefined; }

        const oldName = prop.name;
        const tag = filePathToTag(document.uri.fsPath);
        if (!tag || oldName === toKebab(newName)) { return undefined; }

        const edit = new vscode.WorkspaceEdit();
        const text = document.getText();

        // 1. @prop annotation
        this.renamePropAnnotation(edit, document, text, oldName, newName, prop.isDynamic);

        // 2. <c-vars> attribute
        this.renameCVarsAttr(edit, document, text, oldName, newName);

        // 3. Template body (snake_case references)
        this.renameTemplateBody(edit, document, text, oldName, newName);

        // 4. All usage files
        await this.renameInUsageFiles(edit, tag, oldName, newName);

        return edit;
    }

    private findPropAtPosition(document: vscode.TextDocument, position: vscode.Position): PropAtPosition | undefined {
        const line = document.lineAt(position.line).text;
        const char = position.character;

        // Check @prop annotation: {# @prop :?name:type... #}
        const propRe = /\{#\s*@prop\s+(:?)([\w-]+):/;
        const propMatch = propRe.exec(line);
        if (propMatch) {
            const isDynamic = propMatch[1] === ':';
            const name = propMatch[2];
            // The match ends with the `:` that follows the name.
            const nameEnd = propMatch.index + propMatch[0].length - 1;
            const nameStart = nameEnd - name.length;
            if (char >= nameStart && char <= nameEnd) {
                return { name, isDynamic, range: new vscode.Range(position.line, nameStart, position.line, nameEnd) };
            }
        }

        // Only the declaration's own attributes are props: a `<c-vars>` in a
        // comment or an example is not, and a declaration may span lines. The
        // body starts after the tag name, so `c-vars` itself can't resolve as a
        // prop, and its values are consumed whole, so a word inside one can't
        // either.
        const offset = document.offsetAt(position);
        const cvars = findCVars(document.getText());
        if (!cvars || offset < cvars.bodyOffset || offset >= cvars.end) { return undefined; }

        for (const attr of cvars.attrs) {
            if (attr.kind === 'other') { continue; }
            // The range covers the bare name — the `:` prefix stays put.
            const nameStart = bareNameOffset(attr, cvars.bodyOffset);
            const nameEnd = nameStart + attr.name.length;
            if (offset >= nameStart && offset <= nameEnd) {
                return {
                    name: toKebab(attr.name),
                    isDynamic: attr.kind === 'dynamic',
                    range: new vscode.Range(document.positionAt(nameStart), document.positionAt(nameEnd)),
                };
            }
        }

        return undefined;
    }

    private renamePropAnnotation(edit: vscode.WorkspaceEdit, document: vscode.TextDocument, text: string, oldName: string, newName: string, isDynamic: boolean): void {
        const prefix = isDynamic ? ':' : '';
        const pattern = new RegExp(`(\\{#\\s*@prop\\s+)${escapeRegex(prefix)}${escapeRegex(oldName)}(:)`, 'g');
        let m;
        while ((m = pattern.exec(text)) !== null) {
            const nameStart = m.index + m[1].length + prefix.length;
            const nameEnd = nameStart + oldName.length;
            edit.replace(document.uri,
                new vscode.Range(document.positionAt(nameStart), document.positionAt(nameEnd)),
                toKebab(newName),
            );
        }
    }

    private renameCVarsAttr(edit: vscode.WorkspaceEdit, document: vscode.TextDocument, text: string, oldName: string, newName: string): void {
        const cvars = findCVars(text);
        if (!cvars) { return; }

        for (const attr of cvars.attrs) {
            if (!namesProp(attr, oldName)) { continue; }
            const nameStart = bareNameOffset(attr, cvars.bodyOffset);
            // Preserve original case convention: if c-vars used snake, keep snake
            const replacement = attr.name.includes('_') ? toSnake(newName) : toKebab(newName);
            edit.replace(document.uri,
                new vscode.Range(document.positionAt(nameStart), document.positionAt(nameStart + attr.name.length)),
                replacement,
            );
        }
    }

    private renameTemplateBody(edit: vscode.WorkspaceEdit, document: vscode.TextDocument, text: string, oldName: string, newName: string): void {
        // Template body starts after the <c-vars> declaration
        const cvars = findCVars(text);
        if (!cvars) { return; }
        const bodyStart = cvars.end;
        const body = text.substring(bodyStart);

        // In Django templates, props are snake_case
        const oldSnake = toSnake(oldName);
        const newSnake = toSnake(newName);
        if (oldSnake === newSnake) { return; }

        // Match prop name as a whole word (not inside another word)
        const re = new RegExp(`\\b${escapeRegex(oldSnake)}\\b`, 'g');
        let m;
        while ((m = re.exec(body)) !== null) {
            const absStart = bodyStart + m.index;
            edit.replace(document.uri,
                new vscode.Range(document.positionAt(absStart), document.positionAt(absStart + oldSnake.length)),
                newSnake,
            );
        }
    }

    private async renameInUsageFiles(edit: vscode.WorkspaceEdit, tag: string, oldName: string, newName: string): Promise<void> {
        await this.usageIndex.ready;
        const filePaths = this.usageIndex.getFilePaths(tag);

        for (const filePath of filePaths) {
            try {
                const uri = vscode.Uri.file(filePath);
                const doc = await vscode.workspace.openTextDocument(uri);
                const text = doc.getText();

                // Usages as the shared scanner reads them, so a mention in a
                // comment, script or value is not one, and `c-cardx` is not
                // `c-card`. Only openings and self-closing tags carry attributes.
                for (const usage of findTagUsages(text, tag)) {
                    if (usage.kind === 'close') { continue; }
                    // The lexer already found this tag's end, so the walk cannot fail here.
                    const bodyEnd = findTagEnd(text, usage.nameEnd)!.bodyEnd;
                    for (const attr of scanTagAttributes(text.substring(usage.nameEnd, bodyEnd))) {
                        if (!namesProp(attr, oldName)) { continue; }
                        const nameStart = bareNameOffset(attr, usage.nameEnd);
                        edit.replace(uri,
                            new vscode.Range(doc.positionAt(nameStart), doc.positionAt(nameStart + attr.name.length)),
                            toKebab(newName),
                        );
                    }
                }
            } catch (err) {
                console.error(`[Cotton] Failed to rename prop in: ${filePath}`, err);
            }
        }
    }
}

/** Whether `attr` passes the prop `name`, in either its snake or kebab
 *  spelling. Framework attributes (`::size`, `@click`) pass through Cotton
 *  untouched, so they never do. */
function namesProp(attr: TagAttribute, name: string): boolean {
    return attr.kind !== 'other' && toKebab(attr.name) === toKebab(name);
}

/** Offset of `attr`'s bare name in the source, given where its tag body starts:
 *  past the `:` of the dynamic form, which a rename leaves in place. */
function bareNameOffset(attr: TagAttribute, bodyOffset: number): number {
    return bodyOffset + attr.nameOffset + (attr.kind === 'dynamic' ? 1 : 0);
}
