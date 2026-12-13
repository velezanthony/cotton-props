import * as assert from 'assert';
import { expectNoTags, expectPairs, kindsOf } from './tag-pairing-helpers';

// ── C. Ignored zones ──────────────────────────────────────────────────────

suite('tag-pairing: C ignored zones', () => {

    test('C1: a closing tag inside an HTML comment does not exist', () => {
        const text = '<c-card><!-- </c-card> --></c-card>';
        const tokens = expectPairs(text, 2, [[0, 1]]);
        assert.strictEqual(tokens[1].start, text.lastIndexOf('</c-card>'));
    });

    test('C2: a tag inside a Django {# #} comment does not exist', () => {
        expectPairs('<c-card>{# antes era <c-panel> #}</c-card>', 2, [[0, 1]]);
    });

    test('C3: a tag inside {% comment %} does not exist, so it is not an orphan either', () => {
        expectPairs('<c-card>{% comment %}<c-old>{% endcomment %}</c-card>', 2, [[0, 1]]);
    });

    test('C4: an unterminated HTML comment swallows the rest of the document', () => {
        expectPairs('<c-card><!-- sin cerrar </c-card>', 1, []);
    });

    // ── Annotations: documentation that IS read, in its own scope ──

    test('C5: tags inside an annotation pair with each other', () => {
        expectPairs('{# @trigger <c-button>Abrir</c-button> #}', 2, [[0, 1]]);
    });

    test('C5: an unclosed tag inside an annotation does not make the outer pair ambiguous', () => {
        // [0]<c-card> [1]<c-card> (annotation) [2]</c-card>
        expectPairs('<c-card>{# @trigger <c-card>Abrir #}</c-card>', 3, [[0, 2]]);
    });

    test('C5: annotation tags never pair with tags outside the annotation', () => {
        expectPairs('{# @trigger <c-card> #}</c-card>', 2, []);
        expectPairs('<c-card>{# @trigger </c-card> #}', 2, []);
    });

    test('C5: every annotation keyword that admits content is read', () => {
        for (const kw of ['@description', '@prop', '@slot', '@slot:footer', '@trigger']) {
            expectPairs(`{# ${kw} <c-button>Ok</c-button> #}`, 2, [[0, 1]]);
        }
    });

    test('C5: the keyword must come first — a stray @ later in the comment is prose', () => {
        expectNoTags('{# nota sobre @trigger <c-button>Ok</c-button> #}');
    });

    test('C5b: a component as the default of a slot', () => {
        expectPairs('{# @slot:icon <c-icon name="star" /> #}', 1, []);
        assert.deepStrictEqual(kindsOf('{# @slot:icon <c-icon name="star" /> #}'), ['self']);
        expectPairs('{# @slot <c-badge>Nuevo</c-badge> Texto de ayuda #}', 2, [[0, 1]]);
    });

    test('C5c: @strict and @ignore-unused have no content to read', () => {
        expectNoTags('{# @strict <c-card> #}');
        expectNoTags('{# @ignore-unused por ahora <c-card></c-card> #}');
        expectNoTags('{# @strict #}');
    });

    test('C5c: the unread content of a switch does not disturb the tags around it', () => {
        expectPairs('<c-card>{# @strict <c-card> #}</c-card>', 2, [[0, 1]]);
    });

    test('C5d: Django syntax inside an annotation opens no block', () => {
        // If the {% if %} were read, <c-card> and </c-card> would sit in
        // different branches and the outer pair would break.
        // [0]<c-card> [1]<c-button> [2]</c-button> [3]</c-card>
        expectPairs(
            '<c-card>{# @trigger {% if x %}<c-button>Abrir</c-button> #}</c-card>',
            4, [[0, 3], [1, 2]],
        );
    });

    // ── Broken annotations: nothing inside is detected, not even as code ──

    test('C5e: a multi-line annotation is broken — its tags are not detected', () => {
        expectNoTags('{# @trigger\n   <c-button>Abrir</c-button> #}');
    });

    test('C5e: …and the skip reaches the closing #}, so it cannot pair with outer tags', () => {
        // Were it read as code, </c-card> would close the outer <c-card>.
        expectPairs('<c-card>{# @trigger\n</c-card> #}', 1, []);
    });

    test('I14: an annotation without its #} on the line hides nothing but that line', () => {
        const text = '{# @trigger <c-a>\n<c-b></c-b>';
        const tokens = expectPairs(text, 2, [[0, 1]]);
        assert.strictEqual(tokens[0].name, 'b');
    });

    test('I14: …so its unclosed tag cannot disturb the pair around it', () => {
        expectPairs('<c-card>{# @trigger <c-card>\n</c-card>', 2, [[0, 1]]);
    });

    test('I8: two annotations on one line are two scopes', () => {
        expectPairs('{# @slot <c-a> #} {# @trigger </c-a> #}', 2, []);
    });

    test('I7: <c-slot> inside an annotation pairs within it', () => {
        expectPairs(
            '{# @trigger <c-card><c-slot name="footer">Ok</c-slot></c-card> #}',
            4, [[0, 3], [1, 2]],
        );
    });

    test('I7: <c-vars> inside an annotation is self-closing, written either way', () => {
        assert.deepStrictEqual(kindsOf('{# @trigger <c-vars title="x" /> #}'), ['self']);
        assert.deepStrictEqual(kindsOf('{# @trigger <c-vars title="x"> #}'), ['self']);
    });

    test('I13: a plain multi-line {# #} is only a comment', () => {
        expectNoTags('{# antes era\n   <c-panel> #}');
        expectPairs('<c-card>{# antes era\n<c-panel> #}</c-card>', 2, [[0, 1]]);
    });

    // ── Other zones ──

    test('C6: a tag inside <script> is not a tag', () => {
        expectNoTags('<script>const t = `<c-card>`;</script>');
    });

    test('C6: …nor inside <style>, even with attributes on the element', () => {
        expectNoTags('<style type="text/css">/* <c-card> */</style>');
        expectNoTags('<script type="module">const t = "</c-card>";</script>');
    });

    test('C6: a script between a pair does not disturb it', () => {
        expectPairs('<c-card><script>var s = "</c-card>";</script></c-card>', 2, [[0, 1]]);
    });

    test('C7: a tag inside {% verbatim %} is not a tag', () => {
        expectNoTags('{% verbatim %}<c-card>{% endverbatim %}');
    });

    test('C7: a verbatim region between a pair does not disturb it', () => {
        expectPairs('<c-card>{% verbatim %}</c-card>{% endverbatim %}</c-card>', 2, [[0, 1]]);
    });

    test('C8: a closing tag inside an HTML attribute value is text', () => {
        const text = '<c-card><div title="</c-card>">x</div></c-card>';
        const tokens = expectPairs(text, 2, [[0, 1]]);
        assert.strictEqual(tokens[1].start, text.lastIndexOf('</c-card>'));
    });

    test('C8: a component inside the value of a Cotton attribute is text', () => {
        expectPairs(`<c-card title="<c-icon name='star' />">…</c-card>`, 2, [[0, 1]]);
    });

    test('C8: the same goes for framework attributes of plain HTML tags', () => {
        expectNoTags(`<a x-html="<c-x>">y</a>`);
    });

    test('C8: an apostrophe in plain text is not an attribute value', () => {
        expectPairs(`<c-card>it's here</c-card><c-card>"quoted"</c-card>`, 4, [[0, 1], [2, 3]]);
    });

    test('C6: the closing tag is matched case-insensitively', () => {
        expectNoTags('<SCRIPT><c-x></SCRIPT>');
    });

    test('C6: an unclosed <script> or <style> runs to the end of the document', () => {
        expectPairs('<c-card></c-card><script>var t = "<c-x>"', 2, [[0, 1]]);
        expectPairs('<c-card></c-card><style>/* <c-x> */', 2, [[0, 1]]);
    });

    test('I12: a Django block inside an HTML comment opens nothing', () => {
        // If the {% if %} were read, </c-x> would sit in another branch.
        expectPairs('<c-x><!-- {% if a %} --></c-x><!-- {% endif %} -->', 2, [[0, 1]]);
    });

    test('I12: …nor inside <script> or <style>', () => {
        expectPairs('<c-x><script>{% if a %}</script></c-x><script>{% endif %}</script>', 2, [[0, 1]]);
        expectPairs('<c-x><style>{% if a %}</style></c-x><style>{% endif %}</style>', 2, [[0, 1]]);
    });

    test('I12: …nor inside an attribute value', () => {
        expectPairs('<c-x><div title="{% if a %}"></div></c-x><div title="{% endif %}"></div>', 2, [[0, 1]]);
    });

    test('I15: comment markers inside an attribute value are text', () => {
        expectPairs('<c-card title="{# nota #} <!-- x -->">…</c-card>', 2, [[0, 1]]);
        expectPairs('<c-card><div title="<!-- ">x</div></c-card>', 2, [[0, 1]]);
        expectPairs('<c-card><div title="{# ">x</div></c-card>', 2, [[0, 1]]);
    });

    test('I17: malformed HTML around a pair is text', () => {
        expectPairs('<div title=a>b> texto   si a < b   <c-card>…</c-card>', 2, [[0, 1]]);
    });

    test('I17: an HTML head that never ends does not swallow the document', () => {
        expectPairs('<div class="x <c-card>y</c-card>', 2, [[0, 1]]);
    });
});
