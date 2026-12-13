import * as vscode from 'vscode';
import { COTTON_PREFIX } from '../constants';
import { findComponentFile } from '../scanner';
import { findTagNameAt } from '../tag-scanner';
import { findIsAttributes } from './is-context';

export class DefinitionProvider implements vscode.DefinitionProvider {
    provideDefinition(document: vscode.TextDocument, position: vscode.Position): vscode.DefinitionLink[] | undefined {
        const text = document.getText();
        const offset = document.offsetAt(position);

        // 1. Direct `<c-tag>` / `</c-tag>` reference under cursor.
        const token = findTagNameAt(text, offset);
        if (token) {
            const filePath = findComponentFile(token.name);
            if (!filePath) { return undefined; }
            const range = new vscode.Range(document.positionAt(token.nameStart), document.positionAt(token.nameEnd));
            return linkTo(filePath, range);
        }

        // 2. `<c-component is="literal-target">` — scan the whole document so
        //    multi-line tag declarations are covered.
        for (const ctx of findIsAttributes(text)) {
            if (offset < ctx.valueStart || offset > ctx.valueEnd) { continue; }
            if (ctx.expression || ctx.hasInterpolation) { return undefined; }
            const filePath = findComponentFile(ctx.value);
            if (!filePath) { return undefined; }
            const range = new vscode.Range(
                document.positionAt(ctx.valueStart),
                document.positionAt(ctx.valueEnd),
            );
            return linkTo(filePath, range);
        }

        return undefined;
    }
}

function linkTo(filePath: string, originSelectionRange: vscode.Range): vscode.DefinitionLink[] {
    return [{
        originSelectionRange,
        targetUri: vscode.Uri.file(filePath),
        targetRange: new vscode.Range(0, 0, 0, 0),
        targetSelectionRange: new vscode.Range(0, 0, 0, 0),
    }];
}
