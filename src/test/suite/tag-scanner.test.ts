import * as assert from 'assert';
import { scanTagAttributes, findCottonTags, findCVars, findTagAtOffset, findTagUsages, findTagNameAt, isValidTagName } from '../../core/tag-scanner';

// These fixtures are synthetic. Each one encodes a shape that the previous
// regex-based reader got wrong: a `>` inside a value truncated the tag body, an
// `@`- or `::`-prefixed name was never consumed so the scanner walked into the
// value, and a Django `{# #}` comment inside the tag body was read as prose
// attributes. The names below are invented — they only need the shape.

/** Attribute names as written, in source order — the assertion that matters
 *  most, because every historical bug showed up as extra phantom entries. */
function names(body: string): string[] {
    return scanTagAttributes(body).map(a => a.raw);
}

suite('tag-scanner: scanTagAttributes', () => {

    test('reads bare flags, quoted values, and unquoted values', () => {
        assert.deepStrictEqual(
            names(' wide title="Hello" label=\'World\' count=3 open=False'),
            ['wide', 'title', 'label', 'count', 'open'],
        );
    });

    test('captures values with the quotes stripped', () => {
        const attrs = scanTagAttributes(' title="Hello" label=\'World\' count=3 wide');
        assert.deepStrictEqual(attrs.map(a => a.value), ['Hello', 'World', '3', undefined]);
    });

    test('a double-quoted value may contain single quotes', () => {
        const attrs = scanTagAttributes(` onpick="pick('a', 'b')"`);
        assert.deepStrictEqual(names(` onpick="pick('a', 'b')"`), ['onpick']);
        assert.strictEqual(attrs[0].value, "pick('a', 'b')");
    });

    test('a single-quoted value may contain double quotes', () => {
        const attrs = scanTagAttributes(` config='{"key": "value"}' size="md"`);
        assert.deepStrictEqual(names(` config='{"key": "value"}' size="md"`), ['config', 'size']);
        assert.strictEqual(attrs[0].value, '{"key": "value"}');
    });

    // ── The bug that produced `Duplicate prop 'option'` ──
    test('an @-prefixed value is consumed whole, not tokenized', () => {
        const body = ` @click="pick('{{ row.id }}', '{{ row.slug }}', '{{ row.kind }}')" size="lg"`;
        assert.deepStrictEqual(names(body), ['@click', 'size']);
    });

    test('two @-prefixed attributes do not collapse into a phantom duplicate', () => {
        const body = ` @click="go('{{ item.a }}')" @keyup="go('{{ item.b }}')"`;
        assert.deepStrictEqual(names(body), ['@click', '@keyup']);
    });

    // ── The bug that produced `Duplicate prop 'p'` ──
    test('a ::-prefixed binding is consumed whole, not tokenized', () => {
        const body = ` ::name="'row_' + idx" ::value="store['row_' + idx] || ''" tone="soft"`;
        assert.deepStrictEqual(names(body), ['::name', '::value', 'tone']);
    });

    test('a dotted framework name keeps its modifiers', () => {
        const body = ` @keydown.enter.prevent="submit()" x-on:click.away="close()"`;
        assert.deepStrictEqual(names(body), ['@keydown.enter.prevent', 'x-on:click.away']);
    });

    // ── The bug that produced `Duplicate prop 'de'` / `'el'` ──
    test('a Django comment inside the tag body yields no attributes', () => {
        const body = ` id="panel"\n  {# el valor por defecto de la libreria no sirve aqui #}\n  mode="wide"`;
        assert.deepStrictEqual(names(body), ['id', 'mode']);
    });

    test('two Django comments cannot produce a duplicate from repeated prose', () => {
        const body = ` {# de uno #} a="1" {# de dos #} b="2"`;
        assert.deepStrictEqual(names(body), ['a', 'b']);
    });

    test('Django tags and variables in attribute position yield no attributes', () => {
        const body = ` {% if compact %}compact{% endif %} {{ extra }} size="sm"`;
        assert.deepStrictEqual(names(body), ['compact', 'size']);
    });

    // ── Cotton prop shapes ──
    test('classifies static, dynamic, and framework attributes', () => {
        const attrs = scanTagAttributes(' size="md" :label="expr" @click="go()" ::class="c"');
        assert.deepStrictEqual(attrs.map(a => a.kind), ['static', 'dynamic', 'other', 'other']);
        assert.deepStrictEqual(attrs.map(a => a.name), ['size', 'label', 'click', 'class']);
    });

    test('an unquoted value never swallows the following attribute', () => {
        assert.deepStrictEqual(names(' count=3 wide label="x"'), ['count', 'wide', 'label']);
    });

    test('name and value offsets point at the real source positions', () => {
        const body = ' size="md"';
        const [attr] = scanTagAttributes(body);
        assert.strictEqual(body.substring(attr.nameOffset, attr.nameOffset + attr.raw.length), 'size');
        assert.strictEqual(body.substring(attr.valueOffset!, attr.valueOffset! + attr.value!.length), 'md');
    });

    test('an empty body yields no attributes', () => {
        assert.deepStrictEqual(names(''), []);
    });

    test('an unterminated value does not emit tokens from inside it', () => {
        assert.deepStrictEqual(names(' size="md" label="unclosed and then some words'), ['size', 'label']);
    });
});

suite('tag-scanner: findCottonTags', () => {

    /** The body the scanner hands to attribute reading — the value that used to
     *  be truncated at the first `>` inside a quoted value. */
    function bodyOf(text: string): string {
        const tags = findCottonTags(text);
        assert.strictEqual(tags.length, 1, `expected exactly one tag, got ${tags.length}`);
        return tags[0].body;
    }

    test('finds a simple tag with its name and body', () => {
        const tags = findCottonTags('<c-demo.card size="md">');
        assert.strictEqual(tags.length, 1);
        assert.strictEqual(tags[0].name, 'demo.card');
        assert.strictEqual(tags[0].body.trim(), 'size="md"');
        assert.strictEqual(tags[0].selfClosing, false);
    });

    test('detects a self-closing tag without swallowing the slash into the body', () => {
        const tags = findCottonTags('<c-demo.card size="md" />');
        assert.strictEqual(tags[0].selfClosing, true);
        assert.strictEqual(tags[0].body.trim(), 'size="md"');
    });

    // ── The bug that produced `Duplicate prop 'this'` ──
    test('an arrow function in a value does not truncate the tag body', () => {
        const text = `<c-demo.card state="{ run() { const n = this.$el; this.$emit('go', { after: () => done() }) } }" tone="warn">`;
        const body = bodyOf(text);
        assert.ok(body.includes('tone="warn"'), 'body was truncated before the last attribute');
        assert.deepStrictEqual(names(body), ['state', 'tone']);
    });

    test('a greater-than comparison in a value does not truncate the tag body', () => {
        const body = bodyOf('<c-demo.card state="{ ok() { return this.n > 0 } }" tone="warn">');
        assert.deepStrictEqual(names(body), ['state', 'tone']);
    });

    test('a Django tag containing > inside a value does not truncate the tag body', () => {
        const body = bodyOf('<c-demo.card hint="{% if a > b %}more{% endif %}" tone="warn">');
        assert.deepStrictEqual(names(body), ['hint', 'tone']);
    });

    test('a > inside a single-quoted value does not truncate the tag body', () => {
        const body = bodyOf(`<c-demo.card config='{"op": "a>b"}' tone="warn">`);
        assert.deepStrictEqual(names(body), ['config', 'tone']);
    });

    test('a multi-line tag is read as one tag', () => {
        const tags = findCottonTags('<c-demo.card\n  size="md"\n  tone="warn">');
        assert.strictEqual(tags.length, 1);
        assert.deepStrictEqual(names(tags[0].body), ['size', 'tone']);
    });

    test('finds every tag in a document', () => {
        const tags = findCottonTags('<c-a.b x="1"><c-c.d y="2" /><c-e.f>');
        assert.deepStrictEqual(tags.map(t => t.name), ['a.b', 'c.d', 'e.f']);
    });

    test('a > inside a Django comment in the body does not end the tag', () => {
        const body = bodyOf('<c-demo.card {# a > b, ojo #} size="md">');
        assert.deepStrictEqual(names(body), ['size']);
    });

    test('index and bodyOffset locate the tag in the original text', () => {
        const text = 'lead\n<c-demo.card size="md">';
        const [tag] = findCottonTags(text);
        assert.strictEqual(text.substring(tag.index, tag.index + 12), '<c-demo.card');
        assert.strictEqual(text.substring(tag.bodyOffset, tag.bodyOffset + tag.body.length), tag.body);
    });

    test('an unterminated tag is skipped rather than swallowing the document', () => {
        assert.deepStrictEqual(findCottonTags('<c-demo.card size="md"\n\n<div>text</div>').map(t => t.name), []);
    });
});

// ── Comment regions ───────────────────────────────────────────────────────
//
// A `<c-tag>` written inside prose is not a usage. The scanner used to read the
// raw document, so `{# ... del <c-...> — Cotton no la interpola #}` produced a
// tag named `...` and a "component not found" error on a sentence.
//
// Annotation comments are the deliberate exception: `{# @prop ... #}` and
// friends ARE Cotton definitions, and a tag named inside one is a real
// reference worth resolving — a hover target, and a stale-docs error when the
// component it names no longer exists.

suite('tag-scanner: comment regions', () => {

    function tagNames(text: string): string[] {
        return findCottonTags(text).map(t => t.name);
    }

    test('a tag inside a plain Django comment is not a usage', () => {
        assert.deepStrictEqual(
            tagNames('{# no metas la variable en el atributo del <c-atoms.card> #}'),
            [],
        );
    });

    test('a tag inside an HTML comment is not a usage', () => {
        assert.deepStrictEqual(tagNames('<!-- ojo: no uses <c-atoms.legacy> aqui -->'), []);
    });

    test('a tag inside a {% comment %} block is not a usage', () => {
        assert.deepStrictEqual(
            tagNames('{% comment %} <c-atoms.viejo> ya no existe {% endcomment %}'),
            [],
        );
    });

    test('a tag inside an @prop annotation IS a usage', () => {
        assert.deepStrictEqual(
            tagNames(`{# @prop icon:text | description:"usa <c-atoms.icon>" #}`),
            ['atoms.icon'],
        );
    });

    test('a tag inside an @description annotation IS a usage', () => {
        assert.deepStrictEqual(
            tagNames('{# @description Un wrapper de <c-atoms.card> #}'),
            ['atoms.card'],
        );
    });

    test('a tag inside an @trigger annotation IS a usage', () => {
        assert.deepStrictEqual(
            tagNames('{# @trigger <c-atoms.button>Open</c-atoms.button> #}'),
            ['atoms.button'],
        );
    });

    test('real usages around a comment are still found', () => {
        const text = '<c-a.one />\n{# olvida <c-a.ignored> #}\n<c-a.two />';
        assert.deepStrictEqual(tagNames(text), ['a.one', 'a.two']);
    });

    test('offsets stay aligned with the original text after skipping a comment', () => {
        const text = '{# <c-a.skipped> #}\n<c-a.real x="1">';
        const [tag] = findCottonTags(text);
        assert.strictEqual(tag.name, 'a.real');
        assert.strictEqual(tag.index, text.indexOf('<c-a.real'));
    });

    test('an unterminated comment swallows the rest rather than emitting tags', () => {
        assert.deepStrictEqual(tagNames('{# olvide cerrar <c-a.one /> <c-a.two />'), []);
    });

    test('a comment inside a tag body does not hide the tag itself', () => {
        assert.deepStrictEqual(tagNames('<c-a.card {# nota #} size="md">'), ['a.card']);
    });
});

suite('tag-scanner: isValidTagName', () => {

    test('accepts plain and dotted names', () => {
        for (const name of ['button', 'atoms.button', 'a.b.c', 'chip-group', 'atoms.chip-group']) {
            assert.strictEqual(isValidTagName(name), true, `expected '${name}' to be valid`);
        }
    });

    // `<c-...>` matches the head pattern because `.` has to be allowed for
    // `atoms.button`, so it arrives here as the name `...`. Reporting it as a
    // component that was not found reads as a missing file; it is malformed.
    test('rejects names built only from dots', () => {
        for (const name of ['...', '.', '..']) {
            assert.strictEqual(isValidTagName(name), false, `expected '${name}' to be invalid`);
        }
    });

    test('rejects leading, trailing and doubled dots', () => {
        for (const name of ['.button', 'button.', 'atoms..button', 'atoms.']) {
            assert.strictEqual(isValidTagName(name), false, `expected '${name}' to be invalid`);
        }
    });

    test('rejects an empty name', () => {
        assert.strictEqual(isValidTagName(''), false);
    });
});

// ── Zones that hold text, not tags ───────────────────────────────────────────
//
// What is not a tag for pairing is not a usage for references, hover or
// "unused" either, so `findCottonTags` skips the same zones as the pairing
// lexer. A trailing `<c-ok />` proves each scan ran and only the zone was
// skipped.

suite('tag-scanner: zones that hold text, not tags', () => {

    function tagNames(text: string): string[] {
        return findCottonTags(`${text}<c-ok />`).map(t => t.name);
    }

    test('C6: a tag inside <script> is not a usage', () => {
        assert.deepStrictEqual(tagNames('<script>const t = `<c-a.card>`;</script>'), ['ok']);
    });

    test('C6: a tag inside <style> is not a usage', () => {
        assert.deepStrictEqual(tagNames('<style>/* <c-a.card> */</style>'), ['ok']);
    });

    test('C7: a tag inside {% verbatim %} is not a usage', () => {
        assert.deepStrictEqual(tagNames('{% verbatim %}<c-a.card>{% endverbatim %}'), ['ok']);
    });

    test('C8: a tag inside the value of a plain HTML attribute is not a usage', () => {
        assert.deepStrictEqual(tagNames('<div title="<c-a.card>">x</div>'), ['ok']);
        assert.deepStrictEqual(tagNames(`<a x-html="<c-a.card />">y</a>`), ['ok']);
    });

    test('C8: a tag inside the value of a Cotton attribute is not a usage', () => {
        assert.deepStrictEqual(
            tagNames(`<c-a.outer title="<c-a.inner name='star' />">x</c-a.outer>`),
            ['a.outer', 'ok'],
        );
    });

    test('C5c: the content after @strict / @ignore-unused is not read', () => {
        assert.deepStrictEqual(tagNames('{# @strict <c-a.card> #}'), ['ok']);
        assert.deepStrictEqual(tagNames('{# @ignore-unused por ahora <c-a.card /> #}'), ['ok']);
    });

    test('a script or verbatim region does not hide the tags around it', () => {
        assert.deepStrictEqual(
            tagNames('<c-a.one /><script>var x = "<c-a.no>";</script><c-a.two />{% verbatim %}<c-a.no>{% endverbatim %}<c-a.three />'),
            ['a.one', 'a.two', 'a.three', 'ok'],
        );
    });
});

// ── Text the pairing lexer steps over ────────────────────────────────────────
//
// Some text is neither markup nor an ignored zone: Django `{{ }}` and `{% %}`,
// a comment inside a plain HTML head, the head of a misspelled `<C-vars>` or of
// a tag with an invalid name. The pairing lexer walks past all of it without
// reading a tag, so `findCottonTags` must not find one there either.

suite('tag-scanner: text the pairing lexer steps over', () => {

    function tagNames(text: string): string[] {
        return findCottonTags(`${text}<c-ok />`).map(t => t.name);
    }

    test('a tag inside a Django {{ }} is not a usage', () => {
        assert.deepStrictEqual(tagNames('{{ "<c-a />" }} <c-b />'), ['b', 'ok']);
    });

    test('a tag inside a Django {% %} is not a usage', () => {
        assert.deepStrictEqual(tagNames('{% include "x" with c="<c-a />" %}<c-b />'), ['b', 'ok']);
    });

    test('a tag inside a comment in a plain HTML head is not a usage', () => {
        assert.deepStrictEqual(tagNames('<div {# <c-a /> #}>x</div>'), ['ok']);
    });

    test('a tag inside the value of a misspelled <C-vars> is not a usage', () => {
        assert.deepStrictEqual(tagNames('<C-vars t="<c-a />" />'), ['ok']);
    });

    // Both are long-standing behaviour, pinned so the change above does not
    // move them: only a lowercase `c-` head is reported, with its name as
    // written.
    test('<C-vars> is not reported and <c-VARS> keeps its name as written', () => {
        assert.deepStrictEqual(tagNames('<C-vars b />'), ['ok']);
        assert.deepStrictEqual(tagNames('<c-VARS a="1" />'), ['VARS', 'ok']);
    });

    test('an annotation tag whose > lies past the closing #} is not a usage', () => {
        assert.deepStrictEqual(tagNames('{# @description <c-a t="#}"> #}'), ['ok']);
    });

    // The invalid head is still reported, so diagnostics can call it
    // malformed; its value is text like any other.
    test('a tag inside the value of a tag with an invalid name is not a usage', () => {
        assert.deepStrictEqual(tagNames('<c-... t="<c-a />">'), ['...', 'ok']);
    });
});

suite('tag-scanner: findTagAtOffset', () => {
    function at(marked: string) {
        return findTagAtOffset(marked.replace('|', ''), marked.indexOf('|'));
    }

    test('a closed head: inside it, but not past its >', () => {
        assert.strictEqual(at('<c-a :x="1" |>')?.name, 'a');
        assert.strictEqual(at('<c-a :x="1">|'), undefined);
    });

    test('an unterminated head at the cursor is context', () => {
        const found = at('<c-atoms.button size="md" |');
        assert.strictEqual(found?.name, 'atoms.button');
        assert.strictEqual(found?.index, 0);
        assert.strictEqual(found?.bodyOffset, 15);
    });

    test('an unterminated head stops at the next tag that opens before the cursor', () => {
        assert.strictEqual(at('<c-a <div> |'), undefined);
        assert.strictEqual(at('<c-a <c-b |')?.name, 'b');
    });

    test('the name is cut at the cursor, and needs one character', () => {
        assert.strictEqual(at('<c-atoms.bu|tton')?.name, 'atoms.bu');
        assert.strictEqual(at('<c-|a'), undefined);
        assert.strictEqual(at('<c-|'), undefined);
    });

    test('inside an open quoted value of the head is still that head', () => {
        assert.strictEqual(at('<c-a title="some <c-b |')?.name, 'a');
    });

    test('a head written in raw text, a comment or a value is not found', () => {
        assert.strictEqual(at('<script>"<c-a |</script>'), undefined);
        assert.strictEqual(at('<!-- <c-a | -->'), undefined);
        assert.strictEqual(at('<div title="<c-a |">'), undefined);
    });

    test('many closed tags before the cursor do not hide the head it sits in', () => {
        const closed = '<c-row :a="1 > 0"></c-row>\n'.repeat(500);
        const found = at(`${closed}<c-card title="x" |`);
        assert.strictEqual(found?.name, 'card');
        assert.strictEqual(at(`${closed}<c-card :a="1">|`), undefined);
        assert.strictEqual(at(`<c-card :a="1" |>${closed}`)?.name, 'card');
    });
});

// ── Usages of one component ──────────────────────────────────────────────────
//
// Renaming a component and finding its references both ask "where is c-NAME
// written as a tag?". The answer has to be the same tags pairing sees, so text
// that only mentions the name is never rewritten or reported.

suite('tag-scanner: findTagUsages', () => {

    /** Each usage as the text its name range covers, with its kind. */
    function usages(text: string, name: string): string[] {
        return findTagUsages(text, name).map(t => `${t.kind}:${text.substring(t.nameStart, t.nameEnd)}@${t.nameStart}`);
    }

    test('finds openings, closings and self-closing tags with their name ranges', () => {
        const text = '<c-card>x</c-card><c-card />';
        assert.deepStrictEqual(usages(text, 'card'), ['open:card@3', 'close:card@13', 'self:card@21']);
    });

    test('finds a tag written inside a well-formed annotation', () => {
        const text = '{# @description Wrap it in <c-card> #}';
        assert.deepStrictEqual(usages(text, 'card'), [`open:card@${text.indexOf('card>')}`]);
    });

    test('finds nothing inside comments, raw text, verbatim, values or prose', () => {
        const zones = [
            '<!-- <c-card></c-card> -->',
            '{# old <c-card /> #}',
            '{% comment %}<c-card />{% endcomment %}',
            '<script>const t = "<c-card />";</script>',
            '<style>/* <c-card /> */</style>',
            '{% verbatim %}<c-card />{% endverbatim %}',
            '<div title="<c-card />">x</div>',
            '<c-other label="<c-card />" />',
            'Use c-card for panels, or </c-card if you must.',
        ];
        for (const zone of zones) {
            assert.deepStrictEqual(usages(zone, 'card'), [], zone);
        }
    });

    test('a zone does not hide the usages around it', () => {
        const text = '<c-card /><!-- <c-card /> --><c-card />';
        assert.deepStrictEqual(usages(text, 'card'), ['self:card@3', `self:card@${text.lastIndexOf('card')}`]);
    });

    test('matches the whole name only', () => {
        const text = '<c-cardx></c-cardx><c-card.inner /><c-card-body /><c-a.card />';
        assert.deepStrictEqual(usages(text, 'card'), []);
        assert.deepStrictEqual(usages('<c-atoms.button.label />', 'atoms.button'), []);
        assert.deepStrictEqual(usages('<c-axb />', 'a.b'), []);
    });

    test('a > inside an attribute value does not hide the tag or its closing', () => {
        const text = '<c-card x-data="{ ok: a > b }" :n="1 > 0">body</c-card>';
        assert.deepStrictEqual(usages(text, 'card'), ['open:card@3', `close:card@${text.lastIndexOf('card')}`]);
    });

    test('only a lowercase c- prefix is a usage', () => {
        assert.deepStrictEqual(usages('<C-card></C-card>', 'card'), []);
        assert.deepStrictEqual(usages('<C-vars a="1" />', 'vars'), []);
    });
});

suite('tag-scanner: findTagNameAt', () => {

    /** The name found under `|` in `marked`, which is removed before scanning. */
    function nameAt(marked: string): string | undefined {
        const offset = marked.indexOf('|');
        const text = marked.replace('|', '');
        return findTagNameAt(text, offset)?.name;
    }

    test('resolves an opening, closing and self-closing tag by its name', () => {
        assert.strictEqual(nameAt('<c-atoms.bu|tton>x</c-atoms.button>'), 'atoms.button');
        assert.strictEqual(nameAt('<c-atoms.button>x</c-atoms.bu|tton>'), 'atoms.button');
        assert.strictEqual(nameAt('<c-ic|on />'), 'icon');
    });

    test('covers the c- prefix and the end of the name, not what comes before the < or after the name', () => {
        assert.strictEqual(nameAt('|<c-card />'), undefined);
        assert.strictEqual(nameAt('<|c-card />'), 'card');
        assert.strictEqual(nameAt('<c|-card />'), 'card');
        assert.strictEqual(nameAt('<c-|card />'), 'card');
        assert.strictEqual(nameAt('<c-card| />'), 'card');
        assert.strictEqual(nameAt('<c-card |/>'), undefined);
        assert.strictEqual(nameAt('</c|-card>'), 'card');
    });

    test('resolves a tag on any line of a multi-line document', () => {
        assert.strictEqual(nameAt('<div>\n  <c-ca|rd>\n  </c-card>\n</div>'), 'card');
        assert.strictEqual(nameAt('<c-card\n  title="x"\n>\n</c-ca|rd>'), 'card');
    });

    test('resolves a tag written inside a well-formed annotation', () => {
        assert.strictEqual(nameAt('{# @description Wrap it in <c-ca|rd> #}'), 'card');
    });

    test('a c- inside a word is not a tag', () => {
        assert.strictEqual(nameAt('<music-pl|ayer />'), undefined);
        assert.strictEqual(nameAt('<div class="music-pl|ayer">x</div>'), undefined);
    });

    test('a c- inside a comment, raw text, verbatim, value or prose is not a tag', () => {
        const zones = [
            '<!-- <c-ca|rd /> -->',
            '{# old <c-ca|rd /> #}',
            '{% comment %}<c-ca|rd />{% endcomment %}',
            '<script>const t = "<c-ca|rd />";</script>',
            '<style>/* <c-ca|rd /> */</style>',
            '{% verbatim %}<c-ca|rd />{% endverbatim %}',
            '<div title="<c-ca|rd />">x</div>',
            '<c-other label="c-ca|rd" />',
            'Use c-ca|rd for panels.',
        ];
        for (const zone of zones) {
            assert.strictEqual(nameAt(zone), undefined, zone);
        }
    });

    test('only a lowercase c- prefix is a tag', () => {
        assert.strictEqual(nameAt('<C-ca|rd></C-card>'), undefined);
        assert.strictEqual(nameAt('<C-va|rs a="1" />'), undefined);
    });

    test('reads the whole dotted name', () => {
        assert.strictEqual(nameAt('<c-card.in|ner />'), 'card.inner');
    });
});

suite('tag-scanner: findCVars', () => {

    /** Attribute names of the declaration found in `text`, as written. */
    function declared(text: string): string[] | undefined {
        return findCVars(text)?.attrs.map(a => a.raw);
    }

    test('reads the declaration with its offsets', () => {
        const text = '<div></div>\n<c-vars size="md" :open />\n<p>x</p>';
        const found = findCVars(text)!;
        const index = text.indexOf('<c-vars');
        assert.strictEqual(found.index, index);
        assert.strictEqual(found.bodyOffset, index + '<c-vars'.length);
        assert.strictEqual(found.body, ' size="md" :open ');
        assert.strictEqual(found.selfClosing, true);
        assert.strictEqual(found.end, text.indexOf('/>') + 2);
        assert.deepStrictEqual(found.attrs.map(a => [a.raw, a.value]), [['size', 'md'], [':open', undefined]]);
    });

    test('returns undefined when the file declares nothing', () => {
        assert.strictEqual(findCVars('<div>{{ size }}</div>'), undefined);
        assert.strictEqual(findCVars(''), undefined);
    });

    test('a > inside a value does not end the declaration', () => {
        assert.deepStrictEqual(declared('<c-vars label="a > b" size="sm" />'), ['label', 'size']);
        assert.strictEqual(findCVars('<c-vars label="a > b" size="sm" />')!.attrs[0].value, 'a > b');
    });

    test('a declaration without the self-closing slash is read too', () => {
        const found = findCVars('<c-vars size="md">\n<div></div>')!;
        assert.deepStrictEqual(found.attrs.map(a => a.raw), ['size']);
        assert.strictEqual(found.selfClosing, false);
    });

    test('a declaration spread over several lines is read whole', () => {
        assert.deepStrictEqual(declared('<c-vars\n    size="md"\n    label="x > y"\n    :open\n/>'), ['size', 'label', ':open']);
    });

    test('a <c-vars> in a comment, raw text or an annotation is not the declaration', () => {
        const zones = [
            '<!-- <c-vars stale="x" /> -->',
            '{# <c-vars stale="x" /> #}',
            '{% comment %}<c-vars stale="x" />{% endcomment %}',
            '<script>const t = \'<c-vars stale="x" />\';</script>',
            '<style>/* <c-vars stale="x" /> */</style>',
            '{% verbatim %}<c-vars stale="x" />{% endverbatim %}',
            '{# @trigger <c-vars stale="x" /> #}',
            '{# @prop size:text | description:"write <c-vars stale>" #}',
            '<div title="<c-vars stale />">x</div>',
        ];
        for (const zone of zones) {
            assert.deepStrictEqual(declared(`${zone}\n<c-vars real="y" />`), ['real'], zone);
            assert.strictEqual(findCVars(zone), undefined, zone);
        }
    });

    test('the first declaration counts', () => {
        assert.deepStrictEqual(declared('<c-vars first="1" />\n<c-vars second="2" />'), ['first']);
    });

    test('a declaration whose capitals are wrong is still the declaration', () => {
        assert.deepStrictEqual(declared('<C-VARS size="md">'), ['size']);
        assert.deepStrictEqual(declared('<C-vars size="md">'), ['size']);
        assert.deepStrictEqual(declared('<c-VARS size="md">'), ['size']);
    });

    test('a closing </c-vars> or another component is not a declaration', () => {
        assert.strictEqual(findCVars('</c-vars>'), undefined);
        assert.strictEqual(findCVars('<c-varsity size="md" />'), undefined);
        assert.strictEqual(findCVars('<c-vars.inner size="md" />'), undefined);
    });

    test('a declaration still being typed is not read', () => {
        assert.strictEqual(findCVars('<c-vars size="md"'), undefined);
    });
});
