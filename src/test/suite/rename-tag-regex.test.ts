import * as assert from 'assert';
import { renameUsagesInText, buildDispatchMatchRegex } from '../../core/rename-handler';

/** The text after applying the rename edits, back to front so offsets hold. */
function renamed(text: string, oldTag: string, newTag: string): string {
    const edits = [...renameUsagesInText(text, oldTag, newTag)].sort((a, b) => b.start - a.start);
    let out = text;
    for (const e of edits) { out = out.substring(0, e.start) + e.newText + out.substring(e.end); }
    return out;
}

suite('renameUsagesInText (file-rename usage rewrite)', () => {

    test('renames an exact tag', () => {
        assert.strictEqual(renamed('<c-foo>', 'foo', 'bar'), '<c-bar>');
    });

    test('regression: does NOT touch c-foo-bar', () => {
        const text = '<c-foo-bar></c-foo-bar>';
        assert.strictEqual(renamed(text, 'foo', 'baz'), text, 'Renaming c-foo must NOT corrupt c-foo-bar');
    });

    test('regression: does NOT touch c-foo.child', () => {
        const text = '<c-foo.child></c-foo.child>';
        assert.strictEqual(renamed(text, 'foo', 'baz'), text, 'Renaming c-foo must NOT corrupt c-foo.child');
    });

    test('renames both opening and closing tag', () => {
        assert.strictEqual(renamed('<c-foo>content</c-foo>', 'foo', 'bar'), '<c-bar>content</c-bar>');
    });

    test('renames a self-closing tag', () => {
        assert.strictEqual(renamed('<c-atoms.button />', 'atoms.button', 'atoms.btn'), '<c-atoms.btn />');
    });

    test('renames a tag followed by attributes', () => {
        assert.strictEqual(
            renamed('<c-atoms.button variant="primary">', 'atoms.button', 'atoms.btn'),
            '<c-atoms.btn variant="primary">',
        );
    });

    test('renames a tag with a dotted path', () => {
        assert.strictEqual(
            renamed('<c-atoms.my-button></c-atoms.my-button>', 'atoms.my-button', 'ui.button'),
            '<c-ui.button></c-ui.button>',
        );
    });

    test('does not touch a tag with an extra dot segment', () => {
        const text = '<c-atoms.button.label />';
        assert.strictEqual(renamed(text, 'atoms.button', 'atoms.btn'), text);
    });

    test('treats a dot in the name literally', () => {
        const text = '<c-axb>';
        assert.strictEqual(renamed(text, 'a.b', 'c.d'), text);
    });

    test('renames a tag written inside a well-formed annotation', () => {
        assert.strictEqual(
            renamed('{# @description Wrap it in <c-card> #}', 'card', 'panel'),
            '{# @description Wrap it in <c-panel> #}',
        );
    });

    test('leaves comments, raw text, verbatim, values and prose alone', () => {
        const text = [
            '<!-- <c-card></c-card> -->',
            '{# old <c-card /> #}',
            '{% comment %}<c-card />{% endcomment %}',
            '<script>const t = "<c-card />";</script>',
            '<style>/* <c-card /> */</style>',
            '{% verbatim %}<c-card />{% endverbatim %}',
            '<div title="<c-card />" data-x="c-card">x</div>',
            'Use c-card for panels.',
            '<c-card />',
        ].join('\n');
        const expected = text.replace(/<c-card \/>$/, '<c-panel />');
        assert.strictEqual(renamed(text, 'card', 'panel'), expected);
    });

    test('a > inside an attribute value does not hide the tag or its closing', () => {
        assert.strictEqual(
            renamed('<c-card x-data="{ ok: a > b }">body</c-card>', 'card', 'panel'),
            '<c-panel x-data="{ ok: a > b }">body</c-panel>',
        );
    });
});

suite('buildDispatchMatchRegex (literal is="..." dispatch rename)', () => {

    test('matches single-line literal dispatch and computes value offset', () => {
        const re = buildDispatchMatchRegex('atoms.button');
        const text = '<c-component is="atoms.button" />';
        const matches = [...text.matchAll(re)];
        assert.strictEqual(matches.length, 1);
        const m = matches[0];
        const valueStart = m.index! + m[1].length;
        const valueEnd = valueStart + 'atoms.button'.length;
        assert.strictEqual(text.substring(valueStart, valueEnd), 'atoms.button');
    });

    test('matches multi-line dispatch', () => {
        const re = buildDispatchMatchRegex('atoms.button');
        const text = '<c-component\n    is="atoms.button"\n    class="x"\n/>';
        const matches = [...text.matchAll(re)];
        assert.strictEqual(matches.length, 1);
    });

    test('matches both single and double quoted values', () => {
        const re = buildDispatchMatchRegex('atoms.button');
        const text = `<c-component is="atoms.button" /><c-component is='atoms.button' />`;
        const matches = [...text.matchAll(re)];
        assert.strictEqual(matches.length, 2);
    });

    test('regression: does NOT match prefix dispatch is="atoms.{{ name }}"', () => {
        // Prefix dispatches refer to a namespace, not a specific tag. Renaming
        // one component must not blow up unrelated namespace references.
        const re = buildDispatchMatchRegex('atoms.button');
        const text = '<c-component is="atoms.{{ name }}" />';
        assert.strictEqual([...text.matchAll(re)].length, 0);
    });

    test('regression: does NOT match :is="atoms.button"', () => {
        // :is is always a Django expression — we can't statically rewrite it.
        // (Even if the user wrote a literal-looking string, it would mean a
        // variable lookup at runtime, not a tag name.)
        const re = buildDispatchMatchRegex('atoms.button');
        const text = '<c-component :is="atoms.button" />';
        assert.strictEqual([...text.matchAll(re)].length, 0);
    });

    test('regression: does NOT match a substring tag with extra segment', () => {
        const re = buildDispatchMatchRegex('atoms.button');
        // The closing quote anchors the value — extra segment after means no match.
        const text = '<c-component is="atoms.button.label" />';
        assert.strictEqual([...text.matchAll(re)].length, 0);
    });

    test('regression: does NOT match across two separate tags', () => {
        // [^>]*? must stop at the first '>' so we don't span tag boundaries.
        const re = buildDispatchMatchRegex('atoms.button');
        const text = '<c-component foo="bar"><c-component is="atoms.button" />';
        const matches = [...text.matchAll(re)];
        assert.strictEqual(matches.length, 1);
        // The match must START at the SECOND <c-component, not the first.
        assert.ok(matches[0].index! > text.indexOf('<c-component', 1) - 1);
    });

    test('handles tag name with regex-special characters safely', () => {
        const re = buildDispatchMatchRegex('a.b');
        const text = '<c-component is="axb" />';
        assert.strictEqual([...text.matchAll(re)].length, 0);
    });
});
