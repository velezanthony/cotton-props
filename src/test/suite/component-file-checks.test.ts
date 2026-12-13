import * as assert from 'assert';
import * as vscode from 'vscode';
import {
    extractCVarsInfo,
    checkDuplicateProps,
    checkPropsMissingFromCVars,
    checkDefaultConsistency,
    checkUndocumentedProps,
    checkUnusedProps,
} from '../../core/providers/diagnostics/component-file-checks';
import { getQuickFix } from '../../core/providers/diagnostics/quick-fix-data';

function makeDoc(text: string): vscode.TextDocument {
    return {
        getText: () => text,
        positionAt: (offset: number) => {
            const before = text.substring(0, offset);
            const lines = before.split('\n');
            return new vscode.Position(lines.length - 1, lines[lines.length - 1].length);
        },
        offsetAt: (pos: vscode.Position) => {
            const lines = text.split('\n');
            let offset = 0;
            for (let i = 0; i < pos.line; i++) { offset += lines[i].length + 1; }
            return offset + pos.character;
        },
    } as unknown as vscode.TextDocument;
}

/** Offset of the `n`-th (0-based) occurrence of `needle` in `text`. */
function nth(text: string, needle: string, n = 0): number {
    let at = -1;
    for (let i = 0; i <= n; i++) { at = text.indexOf(needle, at + 1); }
    return at;
}

/** Each diagnostic's range as `[startOffset, endOffset]`. */
function offsets(doc: vscode.TextDocument, diags: vscode.Diagnostic[]): [number, number][] {
    return diags.map(d => [doc.offsetAt(d.range.start), doc.offsetAt(d.range.end)]);
}

suite('Component file checks: reading the <c-vars> declaration', () => {

    test('a > inside a value keeps every attribute after it', () => {
        const text = '<c-vars label="a > b" size="sm" />';
        const cvars = extractCVarsInfo(makeDoc(text), text)!;
        assert.deepStrictEqual([...cvars.values], [['label', 'a > b'], ['size', 'sm']]);
        assert.ok(cvars.names.has('size'));
    });

    test('the tag range covers the whole declaration', () => {
        const text = '<div></div>\n<c-vars label="a > b" size="sm" />\n<p></p>';
        const doc = makeDoc(text);
        const cvars = extractCVarsInfo(doc, text)!;
        assert.deepStrictEqual(
            [doc.offsetAt(cvars.tagRange.start), doc.offsetAt(cvars.tagRange.end)],
            [text.indexOf('<c-vars'), text.indexOf('/>') + 2],
        );
    });

    test('a <c-vars> in raw text or an annotation does not shadow the real one', () => {
        const sources = [
            '<script>const tpl = \'<c-vars stale="x" />\';</script>\n<c-vars real="y" />',
            '{# @trigger <c-vars stale="x" /> #}\n<c-vars real="y" />',
            '<!-- <c-vars stale="x" /> -->\n<c-vars real="y" />',
        ];
        for (const text of sources) {
            const cvars = extractCVarsInfo(makeDoc(text), text)!;
            assert.deepStrictEqual([...cvars.values.keys()], ['real'], text);
        }
    });

    test('a file whose only <c-vars> is commented out declares nothing', () => {
        const text = '<!-- <c-vars stale="x" /> -->\n<div></div>';
        assert.strictEqual(extractCVarsInfo(makeDoc(text), text), undefined);
    });

    test('a missing prop is inserted at the end of the attributes, not inside a value', () => {
        const sources: [string, number][] = [
            ['{# @prop size:text #}\n<c-vars label="a > b" />', -2],
            ['{# @prop size:text #}\n<c-vars label="a > b">', -1],
            ['{# @prop size:text #}\n<c-vars\n  label="a > b"\n/>', -2],
        ];
        // The offset is counted back from the end: just before the `/` of a
        // self-closing declaration, or before the `>` of one without it.
        for (const [text, fromEnd] of sources) {
            const doc = makeDoc(text);
            const { seenDefs } = checkDuplicateProps(doc, text);
            const [diag] = checkPropsMissingFromCVars(doc, seenDefs, extractCVarsInfo(doc, text)!);
            const data = getQuickFix(diag);
            assert.ok(data?.kind === 'missing-from-cvars', text);
            assert.strictEqual(data.insertOffset, text.length + fromEnd, text);
        }
    });
});

suite('Component file checks: positions inside <c-vars>', () => {

    test('a default mismatch is reported on the attribute, not on a letter of the tag name', () => {
        // `a` is also a letter of `c-vars`.
        const text = '{# @prop a:text | default:"x" #}\n<c-vars a="y" />';
        const doc = makeDoc(text);
        const { seenDefs } = checkDuplicateProps(doc, text);
        const diags = checkDefaultConsistency(doc, seenDefs, extractCVarsInfo(doc, text)!);
        const attrAt = text.indexOf(' a="y"') + 1;
        assert.deepStrictEqual(offsets(doc, diags), [[attrAt, attrAt + 1]]);
        const data = getQuickFix(diags[0]);
        assert.ok(data?.kind === 'sync-default');
        assert.deepStrictEqual([data.replaceStart, data.replaceEnd, data.newText], [attrAt, attrAt + 'a="y"'.length, 'a="x"']);
    });

    test('a bare attribute is synced in place, keeping its dynamic prefix', () => {
        const text = '{# @prop :size:text | default:"md" #}\n<c-vars label="a > b" :size />';
        const doc = makeDoc(text);
        const { seenDefs } = checkDuplicateProps(doc, text);
        const [diag] = checkDefaultConsistency(doc, seenDefs, extractCVarsInfo(doc, text)!);
        const prefixAt = text.indexOf(':size />');
        assert.deepStrictEqual(offsets(doc, [diag]), [[prefixAt + 1, prefixAt + 5]]);
        const data = getQuickFix(diag);
        assert.ok(data?.kind === 'sync-default');
        assert.deepStrictEqual([data.replaceStart, data.replaceEnd, data.newText], [prefixAt, prefixAt + 5, ':size="md"']);
    });

    test('a mismatched unquoted value is replaced whole', () => {
        const text = '{# @prop count:number | default:5 #}\n<c-vars count=3 />';
        const doc = makeDoc(text);
        const { seenDefs } = checkDuplicateProps(doc, text);
        const [diag] = checkDefaultConsistency(doc, seenDefs, extractCVarsInfo(doc, text)!);
        const data = getQuickFix(diag);
        assert.ok(data?.kind === 'sync-default');
        const at = text.indexOf('count=3');
        assert.deepStrictEqual([data.replaceStart, data.replaceEnd, data.newText], [at, at + 'count=3'.length, 'count="5"']);
    });

    test('an undocumented attribute after a > in a value is still reported, at its own name', () => {
        const text = '{# @prop label:text #}\n<c-vars label="a > b" extra="1" />';
        const doc = makeDoc(text);
        const { seenDefs } = checkDuplicateProps(doc, text);
        const diags = checkUndocumentedProps(doc, seenDefs, extractCVarsInfo(doc, text)!);
        const at = text.indexOf('extra');
        assert.deepStrictEqual(offsets(doc, diags), [[at, at + 'extra'.length]]);
        const data = getQuickFix(diags[0]);
        assert.ok(data?.kind === 'undocumented');
        assert.strictEqual(data.cVarsOrder, 2);
    });

    test('an attribute after a > in a value is checked for use in the template', () => {
        const text = '<c-vars label="a > b" size="sm" />\n<div>{{ label }}</div>';
        const doc = makeDoc(text);
        const diags = checkUnusedProps(doc, extractCVarsInfo(doc, text)!, text);
        const at = text.indexOf('size');
        assert.deepStrictEqual(offsets(doc, diags), [[at, at + 'size'.length]]);
    });

    test('the template is what follows the real declaration, not a commented copy', () => {
        // Reading the template from after the commented copy would count the
        // real declaration's own `size` as a use.
        const text = '<!-- <c-vars size="sm" /> -->\n<c-vars size="sm" />\n<div></div>';
        const doc = makeDoc(text);
        const diags = checkUnusedProps(doc, extractCVarsInfo(doc, text)!, text);
        const at = nth(text, 'size', 1);
        assert.deepStrictEqual(offsets(doc, diags), [[at, at + 'size'.length]]);
    });
});

suite('checkUnusedProps — a use is a reference inside Django syntax', () => {

    function unused(text: string): string[] {
        const doc = makeDoc(text);
        return checkUnusedProps(doc, extractCVarsInfo(doc, text)!, text).map(d => text.substring(doc.offsetAt(d.range.start), doc.offsetAt(d.range.end)));
    }

    test('a prop mentioned only in a class name, prose or another component\'s attribute is unused', () => {
        assert.deepStrictEqual(
            unused('<c-vars size="md" />\n<div class="text-size-lg"><p>Choose a size</p><c-icon size="sm" /></div>'),
            ['size'],
        );
    });

    test('a prop mentioned only in a comment, a script or as another object\'s attribute is unused', () => {
        assert.deepStrictEqual(
            unused('<c-vars size="md" />\n<!-- {{ size }} --><script>"{{ size }}"</script>{{ obj.size }}'),
            ['size'],
        );
    });

    test('a prop read in an output, a tag, an attribute value or a dynamic attribute is used', () => {
        assert.deepStrictEqual(unused('<c-vars a="1" b="1" c="1" d="1" />\n{{ a|upper }}{% if b %}{% endif %}<div class="x-{{ c }}"></div><c-icon :size="d" />'), []);
    });

    test('a kebab prop is used through its snake spelling only', () => {
        assert.deepStrictEqual(unused('<c-vars full-width />\n<div class="full-width"></div>'), ['full-width']);
        assert.deepStrictEqual(unused('<c-vars full-width />\n{% if full_width %}w{% endif %}'), []);
    });
});
