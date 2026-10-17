import * as assert from 'assert';
import { expectPairs } from './tag-pairing-helpers';

// ── F. Django blocks ──────────────────────────────────────────────────────

suite('tag-pairing: F Django blocks', () => {

    test('F1: a whole block inside the pair — self-closing inside', () => {
        expectPairs('<c-card>{% if x %}<c-icon />{% endif %}</c-card>', 3, [[0, 2]]);
    });

    test('F1: a whole block inside the pair — a pair inside', () => {
        expectPairs('<c-card>{% if x %}<c-badge>Nuevo</c-badge>{% endif %}</c-card>', 4, [[0, 3], [1, 2]]);
    });

    test('F2: a complete pair in each branch never crosses branches', () => {
        expectPairs('{% if a %}<c-x>1</c-x>{% else %}<c-x>2</c-x>{% endif %}', 4, [[0, 1], [2, 3]]);
    });

    test('F2: elif is a boundary too', () => {
        expectPairs('{% if a %}<c-x>1{% elif b %}</c-x>{% endif %}', 2, []);
    });

    test('F3: two openings in two branches and one closing — all three are orphans', () => {
        const text = '{% if a %}<c-x>{% else %}<c-x size="lg">{% endif %}\n  contenido\n</c-x>';
        expectPairs(text, 3, []);
    });

    test('F3: the correct form — the if wraps the prop — is a clean pair', () => {
        expectPairs('<c-x {% if not a %}size="lg"{% endif %}>\n  contenido\n</c-x>', 2, [[0, 1]]);
    });

    test('F4: opening inside the if, closing after the endif', () => {
        expectPairs('{% if a %}<c-x>{% endif %}…</c-x>', 2, []);
    });

    test('F5: a block that is unbalanced inside the pair leaves the outer pair intact', () => {
        expectPairs('<c-card>{% if a %}<c-row>{% endif %}</c-card>', 3, [[0, 2]]);
    });

    test('F6: for / empty — the pair stays in the for, the self-closing sits in the empty', () => {
        const text = '{% for i in items %}<c-item>…</c-item>{% empty %}<c-empty />{% endfor %}';
        expectPairs(text, 3, [[0, 1]]);
    });

    test('F6: empty is a boundary too', () => {
        expectPairs('{% for i in items %}<c-item>{% empty %}</c-item>{% endfor %}', 2, []);
    });

    test('F7: with is a block', () => {
        expectPairs('{% with a=1 %}<c-x></c-x>{% endwith %}', 2, [[0, 1]]);
        expectPairs('<c-card>{% with a=1 %}<c-row>{% endwith %}</c-card>', 3, [[0, 2]]);
        expectPairs('{% with a=1 %}<c-x>{% endwith %}</c-x>', 2, []);
    });

    test('F7: block is a block', () => {
        expectPairs('{% block a %}<c-x>{% endblock %}</c-x>', 2, []);
        expectPairs('{% block a %}<c-x></c-x>{% endblock %}', 2, [[0, 1]]);
    });

    test('F7: nested blocks — a pair is only valid inside one segment', () => {
        expectPairs('{% if a %}{% for i in l %}<c-x>1</c-x>{% endfor %}{% endif %}', 2, [[0, 1]]);
        expectPairs('{% if a %}<c-x>{% for i in l %}</c-x>{% endfor %}{% endif %}', 2, []);
    });

    test('F8: any {% name %} that has its {% endname %} is a block', () => {
        expectPairs('{% cache 500 sidebar %}<c-x>{% endcache %}</c-x>', 2, []);
        expectPairs('{% mytag %}<c-x>{% endmytag %}</c-x>', 2, []);
        expectPairs('{% mytag %}<c-x></c-x>{% endmytag %}', 2, [[0, 1]]);
    });

    test('F8: a tag without its end… counterpart is simple and opens nothing', () => {
        expectPairs(`<c-x>{% url 'home' %}{% csrf_token %}</c-x>`, 2, [[0, 1]]);
    });

    test('F9: an include splits a pair across files — each half is an orphan', () => {
        expectPairs('<c-layout title="Inicio">', 1, []);
        expectPairs('</c-layout>', 1, []);
    });

    test('F9: an extends puts each half in a different block — both are orphans', () => {
        const text = [
            '{% extends "base.html" %}',
            '{% block header %}<c-layout title="Inicio">{% endblock %}',
            '{% block footer %}</c-layout>{% endblock %}',
        ].join('\n');
        expectPairs(text, 2, []);
    });

    // ── I9–I12: what is NOT a block ───────────────────────────────────────

    test('I9: an if without its endif opens nothing — its else does nothing', () => {
        expectPairs('{% if a %}<c-x>{% else %}</c-x>', 2, [[0, 1]]);
        expectPairs('<c-card>{% if a %}<c-x></c-x>{% else %}</c-card>', 4, [[0, 3], [1, 2]]);
    });

    test('I9: an unclosed if does not stop a closed one from being a boundary', () => {
        expectPairs('{% if a %}{% if b %}<c-x>{% endif %}</c-x>', 2, []);
    });

    test('I10: a stray endif or else is ignored', () => {
        expectPairs('<c-x>{% endif %}{% else %}</c-x>', 2, [[0, 1]]);
    });

    test('I10: a stray end of another block does not close the enclosing block', () => {
        expectPairs('{% if a %}<c-x>{% endfor %}{% endif %}</c-x>', 2, []);
    });

    test('I11: {% IF %} and {%- if -%} are not blocks', () => {
        expectPairs('{% IF a %}<c-x>{% endif %}</c-x>', 2, [[0, 1]]);
        expectPairs('{%- if a -%}<c-x>{%- endif -%}</c-x>', 2, [[0, 1]]);
    });

    test('I11: an uppercase end does not close a real block', () => {
        expectPairs('{% if a %}<c-x>{% ENDIF %}{% endif %}</c-x>', 2, []);
    });

    test('I12: an if inside an HTML comment opens no block', () => {
        expectPairs('<!-- {% if a %} --><c-x><!-- {% endif %} --></c-x>', 2, [[0, 1]]);
        expectPairs('{% if a %}<c-x><!-- {% endif %} -->{% endif %}</c-x>', 2, []);
    });
});
