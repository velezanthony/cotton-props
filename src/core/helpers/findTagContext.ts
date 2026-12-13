import * as vscode from 'vscode';
import { findTagAtOffset } from '../tag-scanner';

export function findTagContext(document: vscode.TextDocument, offset: number): string | undefined {
    return findTagAtOffset(document.getText(), offset)?.name;
}
