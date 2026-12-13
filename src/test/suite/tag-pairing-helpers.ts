import * as assert from 'assert';
import { findPartner, scanCottonTags, type TagToken } from '../../core/tag-scanner';

// Shared by the tag-pairing suites. Each test name starts with a case ID whose
// letter is the topic (A basic pairing, B where a tag ends…), so related cases
// sort together.
// The case IDs refer to docs/contributors/tag-pairing.md.
// These suites pin down WHO PAIRS WITH WHOM, the part every feature builds on;
// what a feature does with the answer is tested with that feature.

/** `index: <source text>` per token — what a failure message needs to be read. */
function describeTokens(text: string, tokens: readonly TagToken[]): string {
    return tokens.map((t, i) => `${i}:${text.substring(t.start, t.end)}`).join('  ');
}

function partnerIndex(tokens: readonly TagToken[], i: number): number {
    const partner = findPartner(tokens, i);
    return partner ? tokens.findIndex(t => t.start === partner.start) : -1;
}

/**
 * Asserts the exact token count and the exact pairing.
 *
 * `pairs` lists token indexes (source order) that pair with each other; every
 * token NOT listed must have no partner. Pairing is symmetric, so each pair is
 * checked from both sides: a pair found from its opening must be found from its
 * closing too.
 */
export function expectPairs(text: string, count: number, pairs: [number, number][]): TagToken[] {
    const tokens = scanCottonTags(text);
    const seen = describeTokens(text, tokens);
    assert.strictEqual(tokens.length, count, `token count — got [${seen}] for ${JSON.stringify(text)}`);

    const expected = new Map<number, number>();
    for (const [a, b] of pairs) { expected.set(a, b); expected.set(b, a); }

    for (let i = 0; i < tokens.length; i++) {
        assert.strictEqual(
            partnerIndex(tokens, i),
            expected.get(i) ?? -1,
            `partner of token ${i} (${text.substring(tokens[i].start, tokens[i].end)}) — tokens [${seen}] for ${JSON.stringify(text)}`,
        );
    }
    return tokens;
}

/**
 * Asserts `text` contains no Cotton tag at all.
 *
 * A trailing `<c-ok />` sentinel is scanned with it: "found nothing" is also
 * what a scanner that finds nothing EVER would report, so the sentinel proves
 * the scan ran and the zone was skipped rather than the whole document.
 */
export function expectNoTags(text: string): void {
    const tokens = scanCottonTags(`${text}<c-ok />`);
    assert.deepStrictEqual(
        tokens.map(t => t.name),
        ['ok'],
        `expected no tag in ${JSON.stringify(text)}, got [${describeTokens(`${text}<c-ok />`, tokens)}]`,
    );
}

export function kindsOf(text: string): string[] {
    return scanCottonTags(text).map(t => t.kind);
}
