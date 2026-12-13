import * as assert from 'assert';
import { findDispatchesTo, findIsAttributeInLine, findIsAttributes } from '../../core/providers/is-context';

suite('is-context: findIsAttributeInLine', () => {

    test('finds plain is="..." on c-component', () => {
        const line = '  <c-component is="icons.spinner" class="size-5" />';
        const matches = findIsAttributeInLine(line);
        assert.strictEqual(matches.length, 1);
        assert.strictEqual(matches[0].value, 'icons.spinner');
        assert.strictEqual(matches[0].expression, false);
        assert.strictEqual(matches[0].hasInterpolation, false);
        // valueStart should point at the 'i' of 'icons'.
        assert.strictEqual(line.substr(matches[0].valueStart, 5), 'icons');
        assert.strictEqual(matches[0].valueEnd - matches[0].valueStart, 'icons.spinner'.length);
    });

    test('finds :is="..." and flags as expression', () => {
        const line = '<c-component :is="my_var" />';
        const matches = findIsAttributeInLine(line);
        assert.strictEqual(matches.length, 1);
        assert.strictEqual(matches[0].value, 'my_var');
        assert.strictEqual(matches[0].expression, true);
    });

    test('detects Django {{ }} interpolation', () => {
        const line = '<c-component is="icons.{{ name }}" />';
        const matches = findIsAttributeInLine(line);
        assert.strictEqual(matches.length, 1);
        assert.strictEqual(matches[0].hasInterpolation, true);
    });

    test('ignores non-c-component tags with is attribute', () => {
        // A real <img is="..."> would be plain HTML; we only care about <c-component>.
        const line = '<img is="something" />';
        assert.strictEqual(findIsAttributeInLine(line).length, 0);
    });

    test('returns empty list when no is attribute is present', () => {
        const line = '<c-component class="foo" />';
        assert.strictEqual(findIsAttributeInLine(line).length, 0);
    });

    test('finds multiple c-component tags on the same line', () => {
        const line = '<c-component is="a.x" /><c-component is="b.y" />';
        const matches = findIsAttributeInLine(line);
        assert.strictEqual(matches.length, 2);
        assert.strictEqual(matches[0].value, 'a.x');
        assert.strictEqual(matches[1].value, 'b.y');
        assert.ok(matches[0].valueStart < matches[1].valueStart);
    });
});

suite('is-context: findIsAttributes — multi-line tag declarations', () => {

    test('detects is="..." when the tag is split across lines', () => {
        const text = [
            '<c-component',
            '    is="icons.spinner"',
            '    class="size-5"',
            '/>',
        ].join('\n');
        const matches = findIsAttributes(text);
        assert.strictEqual(matches.length, 1);
        assert.strictEqual(matches[0].value, 'icons.spinner');
        // Offset must point exactly at the `i` of `icons.spinner` in the full document text.
        assert.strictEqual(text.substr(matches[0].valueStart, 'icons.spinner'.length), 'icons.spinner');
    });

    test('detects :is="..." on multi-line declaration and flags as expression', () => {
        const text = '<c-component\n  :is="my_var"\n/>';
        const matches = findIsAttributes(text);
        assert.strictEqual(matches.length, 1);
        assert.strictEqual(matches[0].expression, true);
        assert.strictEqual(matches[0].value, 'my_var');
    });

    test('handles two multi-line dispatch tags in the same document', () => {
        const text = [
            '<c-component',
            '    is="a.x"',
            '/>',
            '<div>',
            '    <c-component',
            '        is="b.y"',
            '    />',
            '</div>',
        ].join('\n');
        const matches = findIsAttributes(text);
        assert.strictEqual(matches.length, 2);
        assert.strictEqual(matches[0].value, 'a.x');
        assert.strictEqual(matches[1].value, 'b.y');
        assert.ok(matches[0].valueStart < matches[1].valueStart, 'second tag should appear later');
    });

    test('does not match tags that never close', () => {
        // Greedy `[\s\S]*?` is non-greedy but still needs a `>` to terminate.
        // An open <c-component with no closing > should not produce a match.
        const text = '<c-component\n    is="icons.foo"';
        assert.strictEqual(findIsAttributes(text).length, 0);
    });
});

suite('is-context: findIsAttributes — tags read by the shared scanner', () => {

    test('a > inside an earlier value does not hide the is attribute', () => {
        const text = '<c-component title="a > b" is="card" />';
        const [match] = findIsAttributes(text);
        assert.strictEqual(match?.value, 'card');
        assert.strictEqual(text.substring(match.valueStart, match.valueEnd), 'card');
    });

    test('a dispatch inside a comment, a script or an attribute value is not read', () => {
        const text = '<!-- <c-component is="card" /> --><script>"<c-component is=\'card\' />"</script><div title=\'<c-component is="card" />\'></div>';
        assert.deepStrictEqual(findIsAttributes(text), []);
    });

    test('an is= written inside another attribute value is not the dispatch target', () => {
        assert.deepStrictEqual(findIsAttributes('<c-component title=\'x is="card"\' />'), []);
    });

    test('data-is is not the dispatch attribute', () => {
        assert.deepStrictEqual(findIsAttributes('<c-component data-is="card" />'), []);
    });

    test('tagStart points at the opening < of the dispatch tag', () => {
        const text = '<p>x</p><c-component is="card" />';
        assert.strictEqual(findIsAttributes(text)[0]?.tagStart, text.indexOf('<c-component'));
    });
});

suite('is-context: findDispatchesTo — literal dispatches to one component', () => {

    test('only a literal is="tag" points at the component', () => {
        const text = '<c-component is="card" /><c-component :is="card" /><c-component is="card.{{ x }}" /><c-component data-is="card" /><c-component is="cards" />';
        assert.deepStrictEqual(findDispatchesTo(text, 'card').map(d => d.tagStart), [0]);
    });
});
