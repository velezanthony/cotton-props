import * as vscode from 'vscode';
import { DIAG_CODE } from '../../constants';
import { toKebab, toSnake } from '../../naming';
import { findCVars } from '../../tag-scanner';
import { findVariableReferences } from '../../template-variables';
import type { CVarsDeclaration, TagAttribute } from '../../tag-scanner';
import { attachQuickFix } from './quick-fix-data';
import { nameVariations, SeenDefs } from './shared';

const PROP_DEF_RE = /\{#\s*@prop\s+(:?)([\w-]+):.*?#\}/g;

export interface CVarsInfo {
    /** The declaration as the shared scanner read it. */
    declaration: CVarsDeclaration;
    /** Its attributes that declare a prop, in source order. */
    props: TagAttribute[];
    tagRange: vscode.Range;
    names: Set<string>;
    values: Map<string, string | null>;
    insertOffset: number;
}

export function extractCVarsInfo(document: vscode.TextDocument, text: string): CVarsInfo | undefined {
    const declaration = findCVars(text);
    if (!declaration) { return undefined; }

    // `@click` and `x-on:click` pass straight through Cotton: never a prop.
    const props = declaration.attrs.filter(a => a.kind !== 'other');
    const tagRange = new vscode.Range(
        document.positionAt(declaration.index),
        document.positionAt(declaration.end),
    );

    const names = new Set<string>();
    const values = new Map<string, string | null>();
    for (const attr of props) {
        nameVariations(attr.name).forEach(v => names.add(v));
        values.set(attr.name, attr.value ?? null);
    }

    // The body stops before a self-closing `/`, so its end is where a new
    // attribute goes with or without one.
    const insertOffset = declaration.bodyOffset + declaration.body.length;

    return { declaration, props, tagRange, names, values, insertOffset };
}

/** Offset in the document of the name of `attr`, a `<c-vars>` attribute,
 *  including its `:` prefix. */
function nameOffsetOf(cvars: CVarsInfo, attr: TagAttribute): number {
    return cvars.declaration.bodyOffset + attr.nameOffset;
}

export function checkDuplicateProps(
    document: vscode.TextDocument,
    text: string,
): { diagnostics: vscode.Diagnostic[]; seenDefs: SeenDefs } {
    const diagnostics: vscode.Diagnostic[] = [];
    const seenDefs: SeenDefs = new Map();

    for (const match of text.matchAll(PROP_DEF_RE)) {
        const isDynamic = match[1] === ':';
        const propName = match[2];
        const nameIdx = match.index! + match[0].indexOf(propName);
        const defaultMatch = match[0].match(/\|\s*default:\s*(?:"([^"]*)"|(\w+))/);
        const hasDefault = !!defaultMatch;
        const defaultValue = hasDefault ? (defaultMatch![1] ?? defaultMatch![2] ?? '') : '';

        if (seenDefs.has(propName)) {
            const dup = new vscode.Diagnostic(
                new vscode.Range(document.positionAt(nameIdx), document.positionAt(nameIdx + propName.length)),
                `Duplicate @prop definition '${propName}'`,
                vscode.DiagnosticSeverity.Error,
            );
            dup.code = DIAG_CODE.DUPLICATE_PROP;
            diagnostics.push(dup);
        } else {
            seenDefs.set(propName, { index: nameIdx, hasDefault, defaultValue, isDynamic });
        }
    }

    return { diagnostics, seenDefs };
}

export function checkPropsMissingFromCVars(
    document: vscode.TextDocument,
    seenDefs: SeenDefs,
    cvars: CVarsInfo,
): vscode.Diagnostic[] {
    const diagnostics: vscode.Diagnostic[] = [];

    for (const [propName, propInfo] of seenDefs) {
        const found = nameVariations(propName).some(v => cvars.names.has(v));
        if (found) { continue; }

        const message = propInfo.hasDefault
            ? `@prop '${propName}' defines default '${propInfo.defaultValue}' but is missing from <c-vars>`
            : `@prop '${propName}' is defined but missing from <c-vars>`;
        const diag = new vscode.Diagnostic(cvars.tagRange, message, vscode.DiagnosticSeverity.Warning);
        diag.code = DIAG_CODE.MISSING_FROM_CVARS;

        const prefix = propInfo.isDynamic ? ':' : '';
        let attrText: string;
        if (!propInfo.hasDefault || propInfo.defaultValue === '') {
            attrText = `${prefix}${propName}`;
        } else if (!propInfo.isDynamic && (propInfo.defaultValue === 'True' || propInfo.defaultValue === 'False')) {
            attrText = `${prefix}${propName}=${propInfo.defaultValue}`;
        } else {
            attrText = `${prefix}${propName}="${propInfo.defaultValue}"`;
        }

        attachQuickFix(diag, {
            kind: 'missing-from-cvars',
            attrText,
            insertOffset: cvars.insertOffset,
        });
        diagnostics.push(diag);
    }

    return diagnostics;
}

export function checkDefaultConsistency(
    document: vscode.TextDocument,
    seenDefs: SeenDefs,
    cvars: CVarsInfo,
): vscode.Diagnostic[] {
    const diagnostics: vscode.Diagnostic[] = [];
    // One entry per name, the last one written winning, as in `values`.
    const byName = new Map(cvars.props.map(a => [a.name, a]));

    for (const [cVarsName, attr] of byName) {
        const cVarsValue = attr.value ?? null;
        const propEntry = [...seenDefs.entries()].find(([propName]) =>
            nameVariations(propName).some(v => nameVariations(cVarsName).includes(v)),
        );
        if (!propEntry) { continue; }

        const [, propInfo] = propEntry;
        const hasPrefix = attr.kind === 'dynamic';
        const fullStart = nameOffsetOf(cvars, attr);
        const attrIdx = fullStart + (hasPrefix ? 1 : 0);

        const buildAttr = (value: string): string => {
            const prefix = hasPrefix ? ':' : '';
            if (!hasPrefix && (value === 'True' || value === 'False')) {
                return `${prefix}${cVarsName}=${value}`;
            }
            return `${prefix}${cVarsName}="${value}"`;
        };

        if (propInfo.hasDefault && propInfo.defaultValue !== '' && cVarsValue === null) {
            const diagRange = new vscode.Range(document.positionAt(attrIdx), document.positionAt(attrIdx + cVarsName.length));
            const diag = new vscode.Diagnostic(
                diagRange,
                `@prop defines default '${propInfo.defaultValue}' for '${cVarsName}' but <c-vars> has no value`,
                vscode.DiagnosticSeverity.Information,
            );
            diag.code = DIAG_CODE.SYNC_DEFAULT;
            attachQuickFix(diag, {
                kind: 'sync-default',
                replaceStart: fullStart,
                replaceEnd: attrIdx + cVarsName.length,
                newText: buildAttr(propInfo.defaultValue),
            });
            diagnostics.push(diag);
        }

        if (!propInfo.hasDefault && cVarsValue !== null) {
            const undocumentedDefault = new vscode.Diagnostic(
                new vscode.Range(document.positionAt(attrIdx), document.positionAt(attrIdx + cVarsName.length)),
                `'${cVarsName}' has default '${cVarsValue}' in <c-vars> but @prop doesn't document a default`,
                vscode.DiagnosticSeverity.Information,
            );
            // Same family as the other two: `@prop` and `<c-vars>` disagree about
            // a default. This is the mirror of the case just above.
            undocumentedDefault.code = DIAG_CODE.SYNC_DEFAULT;
            diagnostics.push(undocumentedDefault);
        }

        if (propInfo.hasDefault && cVarsValue !== null && propInfo.defaultValue !== cVarsValue) {
            const diagRange = new vscode.Range(document.positionAt(attrIdx), document.positionAt(attrIdx + cVarsName.length));
            const diag = new vscode.Diagnostic(
                diagRange,
                `Default mismatch for '${cVarsName}': @prop says '${propInfo.defaultValue}' but <c-vars> has '${cVarsValue}'`,
                vscode.DiagnosticSeverity.Warning,
            );
            diag.code = DIAG_CODE.SYNC_DEFAULT;
            // The whole `name="value"` is replaced, closing quote included. A
            // declaration's quotes are always closed: the scanner does not find
            // a tag whose value runs on.
            const valueEnd = cvars.declaration.bodyOffset + attr.valueOffset! + cVarsValue.length;
            attachQuickFix(diag, {
                kind: 'sync-default',
                replaceStart: fullStart,
                replaceEnd: valueEnd + (attr.quote ? 1 : 0),
                newText: buildAttr(propInfo.defaultValue),
            });
            diagnostics.push(diag);
        }
    }

    return diagnostics;
}

export function checkUndocumentedProps(
    document: vscode.TextDocument,
    seenDefs: SeenDefs,
    cvars: CVarsInfo,
): vscode.Diagnostic[] {
    const diagnostics: vscode.Diagnostic[] = [];

    const docNames = new Set<string>();
    for (const [propName] of seenDefs) {
        nameVariations(propName).forEach(v => docNames.add(v));
    }

    let cVarsOrder = 0;

    for (const attr of cvars.props) {
        const isDyn = attr.kind === 'dynamic';
        const attrName = attr.name;
        const attrVal = attr.value ?? '';
        cVarsOrder++;

        const isDocumented = nameVariations(attrName).some(v => docNames.has(v));
        if (isDocumented) { continue; }

        let guessType = 'text';
        if (attrVal === 'True' || attrVal === 'False') { guessType = 'boolean'; }
        else if (attrVal !== '' && !isNaN(Number(attrVal))) { guessType = 'number'; }

        const propName = toKebab(attrName);
        const prefix = isDyn ? ':' : '';
        const defFilter = attrVal !== '' ? ` | default:${guessType === 'text' ? `"${attrVal}"` : attrVal}` : '';
        const suggestion = `{# @prop ${prefix}${propName}:${guessType}${defFilter} | description:"Description" #}`;

        const attrIdx = nameOffsetOf(cvars, attr) + (isDyn ? 1 : 0);
        const diag = new vscode.Diagnostic(
            new vscode.Range(document.positionAt(attrIdx), document.positionAt(attrIdx + attrName.length)),
            `'${attrName}' is not documented. Add:\n${suggestion}`,
            vscode.DiagnosticSeverity.Information,
        );
        diag.code = DIAG_CODE.UNDOCUMENTED_PROP;
        attachQuickFix(diag, {
            kind: 'undocumented',
            suggestion,
            cVarsOrder,
        });
        diagnostics.push(diag);
    }

    return diagnostics;
}

export function checkUnusedProps(
    document: vscode.TextDocument,
    cvars: CVarsInfo,
    text: string,
): vscode.Diagnostic[] {
    const diagnostics: vscode.Diagnostic[] = [];
    const bodyStart = cvars.declaration.end;

    if (bodyStart >= text.length) { return diagnostics; }

    for (const attr of cvars.props) {
        const varName = attr.name;
        // A use is what a rename would rewrite: a read inside Django syntax, by
        // the snake spelling Django sees. A class name or prose is not one.
        const isUsed = findVariableReferences(text, bodyStart, toSnake(varName)).length > 0;
        if (isUsed) { continue; }

        const varIdx = nameOffsetOf(cvars, attr) + (attr.kind === 'dynamic' ? 1 : 0);
        const unused = new vscode.Diagnostic(
            new vscode.Range(document.positionAt(varIdx), document.positionAt(varIdx + varName.length)),
            `'${varName}' is defined in <c-vars> but never used in the template`,
            vscode.DiagnosticSeverity.Warning,
        );
        unused.code = DIAG_CODE.UNUSED_PROP;
        diagnostics.push(unused);
    }

    return diagnostics;
}

