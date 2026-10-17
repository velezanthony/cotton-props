import * as assert from 'assert';
import { scanCottonTags } from '../../core/tag-scanner';
import { expectNoTags, expectPairs, kindsOf } from './tag-pairing-helpers';

// ── A. Basic pairing ──────────────────────────────────────────────────────

suite('tag-pairing: A basic pairing', () => {

    test('A1: a simple pair', () => {
        expectPairs('<c-card>texto</c-card>', 2, [[0, 1]]);
    });

    test('A1: tokens carry kind, name and exact offsets', () => {
        const text = '<c-atoms.card>x</c-atoms.card><c-icon />';
        const [open, close, self] = scanCottonTags(text);
        assert.ok(open && close && self, 'expected three tokens');

        assert.deepStrictEqual([open.kind, close.kind, self.kind], ['open', 'close', 'self']);
        assert.deepStrictEqual([open.name, close.name, self.name], ['atoms.card', 'atoms.card', 'icon']);

        assert.strictEqual(text.substring(open.start, open.end), '<c-atoms.card>');
        assert.strictEqual(text.substring(open.nameStart, open.nameEnd), 'atoms.card');
        assert.strictEqual(text.substring(close.start, close.end), '</c-atoms.card>');
        assert.strictEqual(text.substring(close.nameStart, close.nameEnd), 'atoms.card');
        assert.strictEqual(text.substring(self.start, self.end), '<c-icon />');
        assert.strictEqual(text.substring(self.nameStart, self.nameEnd), 'icon');
    });

    test('A2: a self-closing tag never has a partner, with or without a space', () => {
        const text = '<c-icon name="x" />\n<c-icon name="x"/>';
        expectPairs(text, 2, []);
        assert.deepStrictEqual(kindsOf(text), ['self', 'self']);
    });

    test('A2: a self-closing tag does not alter the nesting around it', () => {
        expectPairs('<c-card><c-icon /></c-card>', 3, [[0, 2]]);
        expectPairs('<c-card><c-card /></c-card>', 3, [[0, 2]]);
    });

    test('A3: nested tags with different names', () => {
        expectPairs('<c-card><c-button>Ok</c-button></c-card>', 4, [[0, 3], [1, 2]]);
    });

    test('A4: nested same-name tags pair inside-out, from either side', () => {
        // [0]<c-box> [1]<c-box> [2]</c-box> [3]</c-box>
        expectPairs('<c-box><c-box>dentro</c-box></c-box>', 4, [[0, 3], [1, 2]]);
    });

    test('A5: sibling same-name tags never cross', () => {
        expectPairs('<c-item>1</c-item><c-item>2</c-item>', 4, [[0, 1], [2, 3]]);
    });

    test('A6: an opening tag that spans several lines', () => {
        const text = '<c-button\n    variant="primary"\n    size="lg"\n>Guardar</c-button>';
        expectPairs(text, 2, [[0, 1]]);
    });

    test('A7: dotted and hyphenated names', () => {
        expectPairs('<c-atoms.chip-group>x</c-atoms.chip-group>', 2, [[0, 1]]);
    });

    test('A7: a name that is a prefix of another is not confused with it', () => {
        // chip-group wraps a chip: each closes its own name.
        expectPairs(
            '<c-atoms.chip-group><c-atoms.chip>x</c-atoms.chip></c-atoms.chip-group>',
            4, [[0, 3], [1, 2]],
        );
        // …and a chip opening is not closed by a chip-group closing.
        expectPairs('<c-atoms.chip>x</c-atoms.chip-group>', 2, []);
    });

    test('A8: a closing tag may have whitespace before the >', () => {
        expectPairs('<c-card>…</c-card >', 2, [[0, 1]]);
    });

    test('A8: a closing tag may break the line before the >', () => {
        const text = '<c-card>…</c-card\n>';
        const tokens = expectPairs(text, 2, [[0, 1]]);
        assert.strictEqual(tokens[1].end, text.length, 'the close token must include its >');
    });

    test('A9: <C-Card> is not Cotton, so </c-card> is left without an opening', () => {
        const text = '<C-Card>…</c-card>';
        expectPairs(text, 1, []);
        assert.deepStrictEqual(kindsOf(text), ['close']);
    });
});

// ── B. Where a tag ends ───────────────────────────────────────────────────

suite('tag-pairing: B where a tag ends', () => {

    test('B1: a > inside a double-quoted value does not end the tag', () => {
        const text = '<c-button :disabled="count > 3">Ok</c-button>';
        const tokens = expectPairs(text, 2, [[0, 1]]);
        assert.strictEqual(text.substring(tokens[0].start, tokens[0].end), '<c-button :disabled="count > 3">');
    });

    test('B2: single quotes and Alpine values', () => {
        expectPairs(
            `<c-modal @click='() => open = false' x-data="{ a: b > c }">…</c-modal>`,
            2, [[0, 1]],
        );
    });

    test('B3: a > inside Django syntax in the tag itself', () => {
        expectPairs(
            `<c-card {% if a > b %}highlight{% endif %} title="{{ x|default:'>' }}">…</c-card>`,
            2, [[0, 1]],
        );
    });

    test('B4: a > in the value of a nested tag keeps it self-closing', () => {
        expectPairs('<c-card><c-icon :show="a > b" /></c-card>', 3, [[0, 2]]);
    });

    test('B5: an unquoted value ends at the first >', () => {
        expectPairs('<c-badge count=3>…</c-badge>', 2, [[0, 1]]);
    });

    test('B6: an unterminated quote makes the opening not a tag at all', () => {
        const text = '<c-card title="sin cerrar>texto</c-card>';
        // No token for the broken opening; the closing stays, unpaired.
        expectPairs(text, 1, []);
        assert.deepStrictEqual(kindsOf(text), ['close']);
    });

    test('B7: a /> inside a value does not make the tag self-closing', () => {
        const text = '<c-card title="a/>">…</c-card>';
        expectPairs(text, 2, [[0, 1]]);
        assert.deepStrictEqual(kindsOf(text), ['open', 'close']);
    });
});

// ── D. Half-written text ──────────────────────────────────────────────────

suite('tag-pairing: D half-written text', () => {

    test('D1: a tag being typed (no >) is not a token and does not disturb the pair', () => {
        const text = '<c-card>\n  <p>texto</p>\n  <c-b\n</c-card>';
        expectPairs(text, 2, [[0, 1]]);
    });

    test('D1: a name typed at the very end of the document is not a token', () => {
        expectPairs('<c-card>\n  <c-b', 1, []);
        expectPairs('<c-card></c-card>\n<c-', 2, [[0, 1]]);
    });

    test('D2: a complete opening without a closing is an orphan and spares the outer pair', () => {
        expectPairs('<c-card>\n  <c-button>\n</c-card>', 3, [[0, 2]]);
    });

    test('D3: an unclosed opening at the end of the document has no partner', () => {
        expectPairs('<c-card>texto', 1, []);
    });

    test('D4: a closing without an opening has no partner', () => {
        expectPairs('texto</c-card>', 1, []);
    });

    test('D5: an empty or invalid name is not a Cotton tag', () => {
        expectNoTags('<c-> <c-...> <c-.a> </c-> </c-...>');
    });

    test('D5: a tag inside the value of an invalid head does not exist', () => {
        expectNoTags('<c-... t="<c-a />">');
    });
});

// ── E. Crossed and orphan tags ────────────────────────────────────────────

suite('tag-pairing: E crossed and orphan tags', () => {

    test('E1: crossed tags pair with nothing', () => {
        expectPairs('<c-a><c-b></c-a></c-b>', 4, []);
    });

    test('E2: an orphan opening in the middle does not break the outer pair', () => {
        expectPairs('<c-card><c-row></c-card>', 3, [[0, 2]]);
    });

    test('E3: an orphan closing in the middle does not break the outer pair', () => {
        expectPairs('<c-card></c-row></c-card>', 3, [[0, 2]]);
    });

    test('E4: an orphan next to clean pairs breaks none of them', () => {
        const text = '<c-layout>\n  <c-card>…</c-card>\n  <c-row>\n</c-layout>';
        // [0]layout [1]card [2]/card [3]row [4]/layout
        expectPairs(text, 5, [[0, 4], [1, 2]]);
    });
});

// ── G. Special Cotton tags ────────────────────────────────────────────────

suite('tag-pairing: G special Cotton tags', () => {

    test('G1: c-slot pairs like any other tag', () => {
        expectPairs('<c-card><c-slot name="footer">…</c-slot></c-card>', 4, [[0, 3], [1, 2]]);
    });

    test('G2: c-component pairs by the name "component", not by its is=', () => {
        const tokens = expectPairs('<c-component is="atoms.button">…</c-component>', 2, [[0, 1]]);
        assert.strictEqual(tokens[0].name, 'component');
    });

    test('G3: c-vars without a slash is still self-closing', () => {
        const text = '<c-card>\n  <c-vars title="x">\n  …\n</c-card>';
        expectPairs(text, 3, [[0, 2]]);
        assert.deepStrictEqual(kindsOf(text), ['open', 'self', 'close']);
    });
});

// ── I. Pairing decisions ──────────────────────────────────────────────────

suite('tag-pairing: I pairing decisions', () => {

    test('I3: two openings and one closing — the closing takes the nearest opening', () => {
        // [0]<c-a>① [1]<c-a>② [2]</c-a>③
        expectPairs('<c-a>① <c-a>② </c-a>③', 3, [[1, 2]]);
    });

    test('I3: one opening and two closings — the opening takes the first closing', () => {
        // [0]<c-a>① [1]</c-a>② [2]</c-a>③
        expectPairs('<c-a>① </c-a>② </c-a>③', 3, [[0, 1]]);
    });

    test('I4: names are compared exactly, so <c-Card> pairs with </c-Card>', () => {
        const tokens = expectPairs('<c-Card>…</c-Card>', 2, [[0, 1]]);
        assert.strictEqual(tokens[0].name, 'Card');
    });

    test('I4: <c-Card> and </c-card> differ in name, so neither is paired', () => {
        expectPairs('<c-Card>…</c-card>', 2, []);
    });

    test('I5: a stray </c-vars> is a closing token with no partner', () => {
        const text = '<c-vars title="x" />\n</c-vars>';
        expectPairs(text, 2, []);
        assert.deepStrictEqual(kindsOf(text), ['self', 'close']);
    });

    test('I6: misspelled c-vars (capitals) is still a self-closing vars token', () => {
        for (const text of ['<c-VARS title="x">', '<C-vars title="x" />', '<C-VARS title="x">']) {
            const tokens = expectPairs(text, 1, []);
            assert.strictEqual(tokens[0].kind, 'self', text);
            assert.strictEqual(tokens[0].name, 'vars', text);
            assert.strictEqual(text.substring(tokens[0].start, tokens[0].end), text);
        }
    });

    test('I6: the capitals exception is only for vars — <C-Card> stays HTML, <c-Card> keeps its name', () => {
        expectNoTags('<C-Card>x</C-Card>');
        expectNoTags('<C-card />');
        assert.strictEqual(scanCottonTags('<c-Card />')[0].name, 'Card');
    });

    test('I16: an opening cut short by another tag is not a token', () => {
        expectNoTags('<c-a x="1" <p>texto</p>');
    });

    test('I20: CRLF line endings — a closing may break the line before the >', () => {
        const text = '<c-card>\r\n…\r\n</c-card\r\n>';
        const tokens = expectPairs(text, 2, [[0, 1]]);
        assert.strictEqual(text.substring(tokens[0].start, tokens[0].end), '<c-card>');
        assert.strictEqual(text.substring(tokens[1].start, tokens[1].end), '</c-card\r\n>');
        assert.strictEqual(tokens[1].end, text.length);
    });

    test('I21: a tab or a newline before the > of a closing is valid', () => {
        expectPairs('<c-card>…</c-card\t>', 2, [[0, 1]]);
        expectPairs('<c-card>…</c-card\n>', 2, [[0, 1]]);
    });

    test('I22: offsets are JS string indices, as document.offsetAt uses', () => {
        const prefix = 'á 😀 ';
        const text = `${prefix}<c-card>x</c-card>`;
        const [open, close] = expectPairs(text, 2, [[0, 1]]);
        assert.strictEqual(open.start, prefix.length);
        assert.strictEqual(text.substring(open.nameStart, open.nameEnd), 'card');
        assert.strictEqual(text.substring(close.start, close.end), '</c-card>');
        assert.strictEqual(text.substring(close.nameStart, close.nameEnd), 'card');
    });

    test('I24: whitespace of any kind before the > keeps a closing valid', () => {
        expectPairs('<c-card>…</c-card >', 2, [[0, 1]]);
        expectPairs('<c-card>…</c-card\t>', 2, [[0, 1]]);
        expectPairs('<c-card>…</c-card\n>', 2, [[0, 1]]);
    });

    test('I24: a closing with attributes is not a closing, so the opening is orphaned', () => {
        const text = '<c-card>…</c-card class="x">';
        expectPairs(text, 1, []);
        assert.deepStrictEqual(kindsOf(text), ['open']);
    });
});
