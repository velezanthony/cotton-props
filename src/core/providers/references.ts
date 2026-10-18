import * as vscode from 'vscode';
import { COTTON_PREFIX } from '../constants';
import { escapeRegex } from '../regex';
import { findTagNameAt, findTagUsages } from '../tag-scanner';
import type { UsageIndex } from '../usage-index';

export class CottonReferenceProvider implements vscode.ReferenceProvider {
    constructor(private usageIndex: UsageIndex) {}

    async provideReferences(
        document: vscode.TextDocument,
        position: vscode.Position,
    ): Promise<vscode.Location[]> {
        const token = findTagNameAt(document.getText(), document.offsetAt(position));
        if (token) { return this.findUsages(token.name); }

        return [];
    }

    private async findUsages(tag: string): Promise<vscode.Location[]> {
        await this.usageIndex.ready;

        const locations: vscode.Location[] = [];
        const filePaths = this.usageIndex.getFilePaths(tag);
        const dispatchRe = new RegExp(
            `<c-component\\b[^>]*\\bis=(?:"${escapeRegex(tag)}"|'${escapeRegex(tag)}')`,
            'g',
        );

        for (const filePath of filePaths) {
            try {
                const uri = vscode.Uri.file(filePath);
                const doc = await vscode.workspace.openTextDocument(uri);
                const text = doc.getText();

                // Direct `<c-tag>`, `</c-tag>` and `<c-tag />` references, as the
                // shared scanner reads them, so a mention in a comment, script or
                // value is not one. Each is reported where its `c-` starts.
                for (const t of findTagUsages(text, tag)) {
                    locations.push(new vscode.Location(uri, doc.positionAt(t.nameStart - COTTON_PREFIX.length)));
                }

                // `<c-component is="tag">` dispatch references.
                for (const dm of text.matchAll(dispatchRe)) {
                    locations.push(new vscode.Location(uri, doc.positionAt(dm.index!)));
                }
            } catch (err) { console.error(`[Cotton] Failed to read file for references: ${filePath}`, err); }
        }

        return locations;
    }
}

