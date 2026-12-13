import * as assert from 'assert';
import { renameUsagesInText, renameDispatchesInText } from '../../core/rename-handler';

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

/** The text after applying the dispatch rename edits, back to front. */
function renamedDispatches(text: string, oldTag: string, newTag: string): string {
    const edits = [...renameDispatchesInText(text, oldTag, newTag)].sort((a, b) => b.start - a.start);
    let out = text;
    for (const e of edits) { out = out.substring(0, e.start) + e.newText + out.substring(e.end); }
    return out;
}

suite('renameDispatchesInText (literal is="..." dispatch rename)', () => {

    test('renames a single-line literal dispatch', () => {
        assert.strictEqual(renamedDispatches('<c-component is="atoms.button" />', 'atoms.button', 'atoms.btn'), '<c-component is="atoms.btn" />');
    });

    test('renames a multi-line dispatch', () => {
        assert.strictEqual(
            renamedDispatches('<c-component\n    is="atoms.button"\n    class="x"\n/>', 'atoms.button', 'atoms.btn'),
            '<c-component\n    is="atoms.btn"\n    class="x"\n/>',
        );
    });

    test('renames both single and double quoted values', () => {
        assert.strictEqual(
            renamedDispatches(`<c-component is="atoms.button" /><c-component is='atoms.button' />`, 'atoms.button', 'atoms.btn'),
            `<c-component is="atoms.btn" /><c-component is='atoms.btn' />`,
        );
    });

    test('leaves a prefix dispatch, an expression, a longer name and a lookalike name alone', () => {
        const text = '<c-component is="atoms.{{ name }}" /><c-component :is="atoms.button" /><c-component is="atoms.button.label" /><c-component is="atomsxbutton" />';
        assert.strictEqual(renamedDispatches(text, 'atoms.button', 'atoms.btn'), text);
    });

    test('renames only the dispatch tag, not an earlier c-component without is', () => {
        assert.strictEqual(
            renamedDispatches('<c-component foo="bar"><c-component is="atoms.button" />', 'atoms.button', 'atoms.btn'),
            '<c-component foo="bar"><c-component is="atoms.btn" />',
        );
    });

    test('a > inside an earlier value does not hide the dispatch', () => {
        assert.strictEqual(renamedDispatches('<c-component title="a > b" is="card" />', 'card', 'panel'), '<c-component title="a > b" is="panel" />');
    });

    test('a dispatch in a comment or script, an is= inside a value and data-is are left alone', () => {
        const text = '<!-- <c-component is="card" /> --><script>"<c-component is=\'card\' />"</script><c-component title=\'x is="card"\' data-is="card" />';
        assert.strictEqual(renamedDispatches(text, 'card', 'panel'), text);
    });
});
