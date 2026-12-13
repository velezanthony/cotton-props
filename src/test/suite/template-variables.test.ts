import * as assert from 'assert';
import { findVariableReferences } from '../../core/template-variables';

/** `text` with every reference to `name` the helper finds wrapped in brackets,
 *  so a test reads as the template it describes. */
function mark(text: string, name: string, from = 0): string {
    const offsets = findVariableReferences(text, from, name);
    let out = text;
    for (const at of [...offsets].sort((a, b) => b - a)) {
        assert.strictEqual(text.substring(at, at + name.length), name, `offset ${at} is not the name`);
        out = out.substring(0, at) + '[' + name + ']' + out.substring(at + name.length);
    }
    return out;
}

suite('Template variables — references inside Django syntax', () => {

    test('a variable in an output and in a tag is a reference', () => {
        assert.strictEqual(
            mark('{{ size }}{% if size == "lg" %}x{% endif %}', 'size'),
            '{{ [size] }}{% if [size] == "lg" %}x{% endif %}',
        );
    });

    test('a class name, prose and another component\'s attribute are not', () => {
        const text = '<div class="text-size-lg"><p>Choose a size</p><c-icon size="sm" /></div>';
        assert.strictEqual(mark(text, 'size'), text);
    });

    test('a filtered variable and a filter argument are references; a filter name is not', () => {
        assert.strictEqual(
            mark('{{ size|default:"md" }}{{ x|default:size }}{{ x|size }}', 'size'),
            '{{ [size]|default:"md" }}{{ x|default:[size] }}{{ x|size }}',
        );
    });

    test('an attribute of the variable is a reference; the same name on another object is not', () => {
        assert.strictEqual(
            mark('{{ size.label }}{{ obj.size }}', 'size'),
            '{{ [size].label }}{{ obj.size }}',
        );
    });

    test('a longer identifier and a string literal are not references', () => {
        assert.strictEqual(
            mark('{{ sizes }}{{ my_size }}{% if x == "size" %}{% endif %}', 'size'),
            '{{ sizes }}{{ my_size }}{% if x == "size" %}{% endif %}',
        );
    });

    test('a value bound by with is a reference; the name it binds is not', () => {
        assert.strictEqual(
            mark('{% with s=size %}{{ s }}{% endwith %}{% include "x.html" with size=1 %}', 'size'),
            '{% with s=[size] %}{{ s }}{% endwith %}{% include "x.html" with size=1 %}',
        );
    });

    test('the tag name of a {% %} block is not a reference', () => {
        assert.strictEqual(mark('{% size %}{% cycle size "b" %}', 'size'), '{% size %}{% cycle [size] "b" %}');
    });

    test('Django syntax inside an attribute value is a reference', () => {
        assert.strictEqual(
            mark('<div class="btn-{{ size }}" data-x=\'{% if size %}y{% endif %}\'></div>', 'size'),
            '<div class="btn-{{ [size] }}" data-x=\'{% if [size] %}y{% endif %}\'></div>',
        );
    });

    test('the expression of a dynamic Cotton attribute is a reference; its name is not', () => {
        assert.strictEqual(
            mark('<c-icon :size="size" :label="obj.size" size="size" />', 'size'),
            '<c-icon :size="[size]" :label="obj.size" size="size" />',
        );
    });

    test('nothing inside a comment, script, style or verbatim block is a reference', () => {
        const text = [
            '<!-- {{ size }} -->',
            '{# {{ size }} #}',
            '{# @prop size:text The {{ size }} #}',
            '{% comment %}{{ size }}{% endcomment %}',
            '{% verbatim %}{{ size }}{% endverbatim %}',
            '<script>const s = "{{ size }}";</script>',
            '<style>.a { width: {{ size }}; }</style>',
            '<div title="{# {{ size }} #}"></div>',
        ].join('\n');
        assert.strictEqual(mark(text, 'size'), text);
    });

    test('only references from the given offset on are reported', () => {
        const text = '{{ size }}<c-vars size="md" />{{ size }}';
        const from = text.indexOf('/>') + 2;
        assert.strictEqual(mark(text, 'size', from), '{{ size }}<c-vars size="md" />{{ [size] }}');
    });

    test('an unclosed output tag is not read', () => {
        assert.strictEqual(mark('{{ size', 'size'), '{{ size');
    });
});
