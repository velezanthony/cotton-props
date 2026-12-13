import * as assert from 'assert';
import * as vscode from 'vscode';
import { findTagContext } from '../../core/helpers';

function doc(text: string): vscode.TextDocument {
    return {
        getText: () => text,
    } as vscode.TextDocument;
}

suite('findTagContext', () => {

    test('returns tag when cursor is inside opening tag', () => {
        const d = doc('<c-atoms.button ');
        assert.strictEqual(findTagContext(d, 16), 'atoms.button');
    });

    test('returns tag when cursor is right after tag name', () => {
        const d = doc('<c-atoms.button');
        assert.strictEqual(findTagContext(d, 15), 'atoms.button');
    });

    test('returns undefined when cursor is past closing >', () => {
        const d = doc('<c-foo>text');
        assert.strictEqual(findTagContext(d, 10), undefined);
    });

    test('returns undefined when no tag before cursor', () => {
        const d = doc('plain html');
        assert.strictEqual(findTagContext(d, 5), undefined);
    });

    test('returns undefined when offset < 3 (no room for <c-)', () => {
        const d = doc('<c-foo');
        assert.strictEqual(findTagContext(d, 0), undefined);
        assert.strictEqual(findTagContext(d, 2), undefined);
    });

    test('regression: tag starting AT cursor must not be treated as current tag', () => {
        // Cursor is at offset 16 (right after first tag's space).
        // A second tag <c-other starts exactly at offset 16.
        // findTagContext should still return the FIRST tag (atoms.button), not <c-other.
        const d = doc('<c-atoms.button <c-other>');
        assert.strictEqual(findTagContext(d, 16), 'atoms.button');
    });

    test('returns last tag when multiple open tags exist', () => {
        // First tag closed, second tag open — cursor inside second
        const d = doc('<c-first>content <c-second ');
        assert.strictEqual(findTagContext(d, 26), 'second');
    });

    test('tag with dotted path (category.name)', () => {
        const d = doc('<c-molecules.card ');
        assert.strictEqual(findTagContext(d, 17), 'molecules.card');
    });

    test('tag with kebab-case name', () => {
        const d = doc('<c-my-custom-tag ');
        assert.strictEqual(findTagContext(d, 16), 'my-custom-tag');
    });

    // The cursor is written as `|` so each case reads as the text the user sees.
    function at(marked: string): string | undefined {
        const offset = marked.indexOf('|');
        return findTagContext(doc(marked.replace('|', '')), offset);
    }

    suite('uses the scanner rules to find the head', () => {
        test('a tag inside a Django comment in the head is not the current tag', () => {
            assert.strictEqual(at('<c-atoms.button {# <c-x> #} |'), 'atoms.button');
        });

        test('a tag inside a quoted value in the head is not the current tag', () => {
            assert.strictEqual(at('<c-atoms.button title="<c-x>" |'), 'atoms.button');
        });

        test('a > inside a value does not end the head', () => {
            assert.strictEqual(at('<c-atoms.button :show="a > b" |'), 'atoms.button');
        });

        test('a head that is still being typed (no > yet) counts', () => {
            assert.strictEqual(at('<p>hi</p>\n<c-atoms.button size="md" |'), 'atoms.button');
        });

        test('inside an HTML comment there is no context', () => {
            assert.strictEqual(at('<!-- <c-atoms.button |'), undefined);
            assert.strictEqual(at('<!-- <c-atoms.button | -->'), undefined);
        });

        test('inside a script or style there is no context', () => {
            assert.strictEqual(at('<script>var a = "<c-atoms.button |</script>'), undefined);
            assert.strictEqual(at('<style>/* <c-atoms.button | */</style>'), undefined);
        });

        test('inside a verbatim block there is no context', () => {
            assert.strictEqual(at('{% verbatim %}<c-atoms.button |{% endverbatim %}'), undefined);
        });

        test('inside the value of a plain HTML attribute there is no context', () => {
            assert.strictEqual(at('<div title="<c-atoms.button |">'), undefined);
        });

        test('plain text after a closed tag has no context', () => {
            assert.strictEqual(at('<c-atoms.button :a="x > y">text |'), undefined);
            assert.strictEqual(at('<c-atoms.button title="<c-x>">text |'), undefined);
        });
    });
});
