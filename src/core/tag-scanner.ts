/**
 * The canonical reader for a Cotton tag, its attributes and its pair.
 *
 * Why this is a scanner and not a regex: a regex has no notion of "I am inside
 * a value". Every attribute reader in this extension used to be its own
 * `/\s(:?)([\w-]+)(?:=...)?/g`-shaped pattern, and each one leaked the same
 * three ways:
 *
 *   1. The tag body was found with `[^>]*?`, so a `>` inside a value — an arrow
 *      function, `a > b`, `{% if a > b %}` — truncated the body mid-value and
 *      threw away the closing quote. The value group was optional, so the
 *      attribute then read as a bare flag and the cursor landed *inside* the
 *      expression, turning every identifier into a phantom attribute.
 *   2. Framework prefixes were not in the name character class. `@click` and
 *      `::value` were never matched, so their values were never consumed and
 *      the same walk-into-the-value happened.
 *   3. Django `{# ... #}` comments inside a tag body were read as attributes,
 *      so ordinary prose became a list of phantom attributes.
 *
 * Phantom attributes are not a cosmetic problem. They produce false "duplicate"
 * and "unknown prop" diagnostics, and — worse — a phantom that happens to share
 * a required prop's name silently suppresses that prop's missing-required
 * warning. This module exists so there is exactly one place that gets it right.
 *
 * Pairing has the same history. Features that rewrite both halves of a tag found
 * the closing with their own pattern and a bare search for `>`, so a `>` inside a
 * value, or a tag inside a comment, sent them to the wrong closing. Typing a new
 * tag inside a parent could rename the parent's closing. `scanCottonTags`
 * resolves every pair once, with the same rules as the attribute readers, and
 * reports a pair only when it is unambiguous.
 *
 * Everything here is pure: no `vscode` import, no I/O.
 */

import { BUILTIN, COTTON_PREFIX, COTTON_TAG_PREFIX } from './constants';

/** What an attribute is, from Cotton's point of view.
 *  - `static`  — `size="md"`, a plain prop with a literal value.
 *  - `dynamic` — `:size="expr"`, Cotton's expression form of the same prop.
 *  - `other`   — `@click`, `::class`, `x-on:click.away`: framework attributes
 *                that Cotton passes straight through. Never a declared prop, so
 *                prop-facing checks must skip them. */
export type AttrKind = 'static' | 'dynamic' | 'other';

export interface TagAttribute {
    /** The name exactly as written, prefixes included (`:size`, `@click`). */
    raw: string;
    /** The name with any leading `@`/`:` markers stripped — the prop-facing
     *  name. `:size` and `size` both yield `size`. */
    name: string;
    kind: AttrKind;
    /** Value with surrounding quotes removed. `undefined` for a bare flag. */
    value?: string;
    /** The quote character used, or `''` when the value was unquoted. */
    quote?: string;
    /** Offset of `raw` within the scanned body. */
    nameOffset: number;
    /** Offset of the value's first character (inside the quotes) within the
     *  scanned body. `undefined` when there is no value. */
    valueOffset?: number;
}

export interface CottonTag {
    /** Dotted tag name without the `c-` prefix (`atoms.button`). */
    name: string;
    /** Attribute body: everything between the name and the closing `>`, with a
     *  self-closing `/` excluded. Carries its leading whitespace. */
    body: string;
    /** Offset of the `<` in the source text. */
    index: number;
    /** Offset of `body` in the source text. */
    bodyOffset: number;
    selfClosing: boolean;
    /** Offset one past the closing `>`. */
    end: number;
}

/** A plain prop: `size`. Deliberately excludes `.` and `:` so `x-on:click` and
 *  `foo.bar` fall through to `other`. The leading `[A-Za-z_]` anchor is what
 *  stops an unquoted value (`count=3`) from ever reading as a prop named `3`. */
const STATIC_NAME_RE = /^[A-Za-z_][\w-]*$/;
/** Cotton's dynamic form: exactly one leading colon, then a plain prop name. */
const DYNAMIC_NAME_RE = /^:[A-Za-z_][\w-]*$/;

/** Django constructs that may appear inside a tag body and must be skipped
 *  wholesale — their contents are not attributes and may contain `>` or an
 *  unbalanced quote. */
const DJANGO_BLOCKS: readonly [string, string][] = [
    ['{#', '#}'],
    ['{%', '%}'],
    ['{{', '}}'],
];

function isSpace(ch: string): boolean {
    return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v';
}

/** An attribute name may start with a framework marker or a letter. A digit is
 *  deliberately not a valid start — see STATIC_NAME_RE. */
function isNameStart(ch: string): boolean {
    return ch === '@' || ch === ':' || /[A-Za-z_]/.test(ch);
}

const NAME_CHAR_RE = /[\w.:-]/;

/** Hoisted rather than a literal inside the function: this runs once per
 *  character of every tag body, and a fresh regex per call was measurable. */
function isNameChar(ch: string): boolean {
    return NAME_CHAR_RE.test(ch);
}

/** If `text` opens a Django block at `i`, return the offset just past its
 *  closing delimiter — or `text.length` when it is never closed, so callers
 *  consume the remainder instead of reading prose as attributes. */
function skipDjangoBlock(text: string, i: number): number | undefined {
    // Every Django construct opens with `{`. Checking that one character first
    // avoids three startsWith() calls per scanned character.
    if (text[i] !== '{') { return undefined; }
    for (const [open, close] of DJANGO_BLOCKS) {
        if (!text.startsWith(open, i)) { continue; }
        const end = text.indexOf(close, i + open.length);
        return end === -1 ? text.length : end + close.length;
    }
    return undefined;
}

function classify(raw: string): AttrKind {
    if (STATIC_NAME_RE.test(raw)) { return 'static'; }
    if (DYNAMIC_NAME_RE.test(raw)) { return 'dynamic'; }
    return 'other';
}

/**
 * Read every attribute out of a tag body.
 *
 * Handles: bare flags (`wide`), both quote styles, unquoted values (`count=3`),
 * whitespace around `=`, framework prefixes (`@click`, `::value`,
 * `x-on:click.away`), and Django blocks in attribute position. A value is
 * always consumed as one unit, so its contents can never surface as attributes.
 */
export function scanTagAttributes(body: string): TagAttribute[] {
    const attrs: TagAttribute[] = [];
    let i = 0;

    while (i < body.length) {
        const ch = body[i];

        if (isSpace(ch)) { i++; continue; }

        const afterBlock = skipDjangoBlock(body, i);
        if (afterBlock !== undefined) { i = afterBlock; continue; }

        // Anything that cannot start a name is stray punctuation (a lone `/`, a
        // quote left over from malformed markup). Step over one character so the
        // scan always advances.
        if (!isNameStart(ch)) { i++; continue; }

        const nameOffset = i;
        // The start character is consumed unconditionally: `@` opens a name but
        // is not a name character, so testing it against isNameChar would read
        // zero characters and never advance the scan.
        i++;
        while (i < body.length && isNameChar(body[i])) { i++; }
        const raw = body.substring(nameOffset, i);

        // A prefix with nothing behind it (`@`, `::`) is stray punctuation, not
        // an attribute. `i` has already advanced, so the scan still progresses.
        if (stripPrefix(raw) === '') { continue; }

        // Cotton's tag parser tolerates spaces around `=`, so look past
        // whitespace for one — but only commit to consuming it if it is there,
        // otherwise this is a bare flag and the whitespace belongs to the next
        // attribute.
        let probe = i;
        while (probe < body.length && isSpace(body[probe])) { probe++; }

        if (body[probe] !== '=') {
            attrs.push({ raw, name: stripPrefix(raw), kind: classify(raw), nameOffset });
            continue;
        }

        probe++;
        while (probe < body.length && isSpace(body[probe])) { probe++; }

        const quote = body[probe];
        if (quote === '"' || quote === '\'') {
            const valueOffset = probe + 1;
            const close = body.indexOf(quote, valueOffset);
            // An unterminated value means the author is mid-edit. Treat the rest
            // of the body as the value rather than tokenizing prose out of it.
            const valueEnd = close === -1 ? body.length : close;
            attrs.push({
                raw, name: stripPrefix(raw), kind: classify(raw),
                value: body.substring(valueOffset, valueEnd),
                quote, nameOffset, valueOffset,
            });
            i = close === -1 ? body.length : close + 1;
            continue;
        }

        // Unquoted value: `count=3`, `open=False`. Ends at whitespace or at the
        // tag's own punctuation.
        const valueOffset = probe;
        while (probe < body.length && !isSpace(body[probe]) && body[probe] !== '/' && body[probe] !== '>') { probe++; }
        attrs.push({
            raw, name: stripPrefix(raw), kind: classify(raw),
            value: body.substring(valueOffset, probe),
            quote: '', nameOffset, valueOffset,
        });
        i = probe;
    }

    return attrs;
}

function stripPrefix(raw: string): string {
    return raw.replace(/^[@:]+/, '');
}

export interface TagEnd {
    /** Offset of the closing `>`. */
    gt: number;
    /** Offset one past the last body character, excluding a self-closing `/`. */
    bodyEnd: number;
    selfClosing: boolean;
}

/** Walk from just past a tag name to its closing `>`, stepping over quoted
 *  values and Django blocks so a `>` inside either does not end the tag.
 *  Returns `undefined` for a tag that is never closed — a `<` at this level
 *  means the author left it open, and swallowing the rest of the document would
 *  be far worse than skipping one tag.
 *
 *  Exported so a caller that already knows where a head starts (tag completion
 *  asking whether the text after the cursor closes a tag) shares this one
 *  definition of where a tag ends. */
export function findTagEnd(text: string, from: number): TagEnd | undefined {
    let i = from;
    while (i < text.length) {
        const ch = text[i];

        const afterBlock = skipDjangoBlock(text, i);
        if (afterBlock !== undefined) {
            if (afterBlock >= text.length) { return undefined; }
            i = afterBlock;
            continue;
        }

        if (ch === '"' || ch === '\'') {
            const close = text.indexOf(ch, i + 1);
            if (close === -1) { return undefined; }
            i = close + 1;
            continue;
        }

        if (ch === '>') {
            let k = i - 1;
            while (k >= from && isSpace(text[k])) { k--; }
            const selfClosing = text[k] === '/';
            return { gt: i, bodyEnd: selfClosing ? k : i, selfClosing };
        }

        if (ch === '<') { return undefined; }

        i++;
    }
    return undefined;
}

/** Dotted segments of word characters — `atoms.chip-group`. Rejects a name that
 *  is only dots, or has a leading, trailing, or doubled dot. */
const VALID_TAG_NAME_RE = /^[\w-]+(?:\.[\w-]+)*$/;

/**
 * Whether `name` could name a Cotton component at all.
 *
 * The head pattern has to allow `.` so `atoms.button` matches, which means
 * `<c-...>` — a perfectly ordinary thing to write in a sentence — arrives as the
 * name `...`. Reporting that as a component that was not found reads as a
 * missing file; it is malformed, and callers should say so instead.
 */
export function isValidTagName(name: string): boolean {
    return VALID_TAG_NAME_RE.test(name);
}

/** The opening of a Cotton annotation, capturing its reserved word. Cotton
 *  annotations live inside `{# ... #}`, so a comment carrying one is a
 *  DEFINITION, not prose. Markup written inside it — `@trigger`'s HTML, a
 *  `description:` that names a component — is a real reference worth resolving,
 *  which is why `lexTemplate` never skips a well-formed one. It does skip the
 *  switches and any annotation that does not close on its own line.
 *  Sticky: it is tried at one offset, where a `{#` was found. Whitespace may sit
 *  between `{#` and the word, but nothing else: the word has to come FIRST. */
const ANNOTATION_HEAD_RE = /\{#\s*@(prop|description|slot|trigger|strict|ignore-unused)\b/y;

/** Comment forms whose contents are never Cotton code. `{# #}` is handled
 *  separately because it is also where annotations live. */
const PLAIN_COMMENTS: readonly [string, string][] = [
    ['<!--', '-->'],
    ['{% comment %}', '{% endcomment %}'],
];

/**
 * Find every `<c-NAME ...>` opening tag in `text`, quote- and Django-aware.
 *
 * Any caller that reads attributes should start here, not from a regex: a
 * `[^>]*?` tag body silently truncates at the first `>` inside a value, which is
 * exactly what let JavaScript identifiers leak out of `x-data`-style attributes
 * and be reported as props.
 *
 * These are the heads `lexTemplate` reads, so what is not a tag for pairing is
 * not a usage either: comments, script/style text, verbatim, values, Django
 * `{{ }}` and `{% %}`, switch and broken annotations. Two differences from the
 * pairing tokens are kept on purpose. A head with an invalid name (`<c-...>`) is
 * reported, so diagnostics can call it malformed instead of missing. And only a
 * lowercase `c-` counts, with the name as written: `<C-vars>` is not reported
 * and `<c-VARS>` is reported as `VARS`.
 */
export function findCottonTags(text: string): CottonTag[] {
    return lexTemplate(text).heads;
}

/**
 * Every direct usage of the component `name` in `text`: its openings, closings
 * and self-closing tags, as the pairing lexer reads them.
 *
 * Renaming a component rewrites these and find-references reports them, so the
 * two can never disagree with each other or with pairing about what a usage is.
 * Searching for the string `c-NAME` instead rewrites comments, scripts,
 * attribute values and prose that merely mention it. The lexer reads the whole
 * name, so `c-cardx` and `c-card.inner` are other components, not `card`.
 *
 * Only a lowercase `c-` counts: the lexer forgives `<C-vars>` as a misspelled
 * `c-vars`, but Cotton does not render it, so it is not a usage.
 */
export function findTagUsages(text: string, name: string): TagToken[] {
    return lexTemplate(text).tokens.filter(t =>
        t.name === name && text.startsWith(`${COTTON_PREFIX}${name}`, t.nameStart - COTTON_PREFIX.length));
}

/**
 * The tag whose `c-NAME` the offset touches: from the `c` of the prefix to one
 * past the last character of the name, so a cursor resting right after the name
 * still counts. The `<` and the attributes are not part of it.
 *
 * Hover, go to definition and find references used to sweep the cursor line for
 * `c-` followed by word characters, which also hit `music-player`, comments,
 * scripts, attribute values and prose, and never saw a tag on another line.
 * Reading it off the lexer's tokens means they agree with pairing and rename on
 * what a tag is. Only a lowercase `c-` counts, as in `findTagUsages`.
 */
export function findTagNameAt(text: string, offset: number): TagToken | undefined {
    return lexTemplate(text).tokens.find(t =>
        offset >= t.nameStart - COTTON_PREFIX.length && offset <= t.nameEnd
        && text.startsWith(COTTON_PREFIX, t.nameStart - COTTON_PREFIX.length));
}

/** The opening head the cursor sits in. */
export interface TagAtOffset {
    /** Dotted name as far as the cursor has typed it. */
    name: string;
    /** Offset of the `<`. */
    index: number;
    /** Offset one past `name`: where the attributes start. */
    bodyOffset: number;
}

/** A head that may hold the cursor. `end` is one past its `>`, or `Infinity`
 *  for a head that has none yet. */
interface HeadCandidate extends OpenHead {
    end: number;
}

/**
 * The Cotton opening head that `offset` sits inside, read with the same lexer as
 * `findCottonTags`, so a tag in a comment, raw text or a value is never the
 * answer and a `>` inside a value never ends the head.
 *
 * The cursor counts as inside a head when the text from the `<` up to `offset`
 * has not reached its `>`. A head with no `>` yet counts too — completion runs
 * while the tag is being typed — as long as nothing else opens before the
 * cursor. The `<c-` prefix is not inside: at least one character of the name
 * must be before `offset`, and the name is cut at `offset`.
 *
 * This runs on every keystroke, so candidates are sorted once and walked
 * backwards from the cursor: the nearest head that reaches it wins and nothing
 * before it is examined, apart from the heads whose quoted value it sits in.
 */
export function findTagAtOffset(text: string, offset: number): TagAtOffset | undefined {
    const { heads, openHeads } = lexTemplate(text);
    const candidates: HeadCandidate[] = [
        ...heads.map(h => ({ index: h.index, nameEnd: h.bodyOffset, end: h.end })),
        ...openHeads.map(h => ({ ...h, end: Infinity })),
    ];
    candidates.sort((x, y) => x.index - y.index);

    let i = lastBefore(candidates, offset - COTTON_TAG_PREFIX.length);
    // A head that ended before the cursor is ruled out by comparing offsets; only
    // the rest pay for reading the head.
    while (i >= 0 && !(candidates[i].end > offset && headReaches(text, candidates[i], offset, QUOTE_AND_GT))) { i--; }
    if (i < 0) { return undefined; }

    // A `<c-` written inside the quoted value of the head before it is text.
    while (i > 0
        && candidates[i - 1].end > offset
        && headReaches(text, candidates[i - 1], candidates[i].index, QUOTE_CLOSERS)) { i--; }

    const best = candidates[i];
    const nameEnd = Math.min(best.nameEnd, offset);
    return { name: text.substring(best.index + COTTON_TAG_PREFIX.length, nameEnd), index: best.index, bodyOffset: nameEnd };
}

/** The quoted attribute value the cursor is typing in a Cotton head. */
export interface ValueAtOffset {
    /** Tag name without the `c-` prefix. */
    tag: string;
    /** Attribute name as written, prefixes included (`is`, `:is`). */
    attribute: string;
    /** The value from its opening quote up to the cursor. */
    partial: string;
}

/** The value being typed at `offset`, read like the rest of the head: a `>` or
 *  an `attr="` inside an earlier value does not open or close anything. */
export function findValueAtOffset(text: string, offset: number): ValueAtOffset | undefined {
    const head = findTagAtOffset(text, offset);
    if (!head) { return undefined; }
    const before = text.substring(head.bodyOffset, offset);
    // Closing the value at the cursor tells which attribute it belongs to.
    for (const quote of ['"', '\'']) {
        const last = scanTagAttributes(before + quote).at(-1);
        if (last?.quote === quote && last.value !== undefined && last.valueOffset! + last.value.length === before.length) {
            return { tag: head.name, attribute: last.raw, partial: last.value };
        }
    }
    return undefined;
}

/** Index of the last candidate that starts before `limit`, or `-1`. */
function lastBefore(candidates: readonly HeadCandidate[], limit: number): number {
    let lo = 0;
    let hi = candidates.length - 1;
    let found = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (candidates[mid].index < limit) { found = mid; lo = mid + 1; } else { hi = mid - 1; }
    }
    return found;
}

/** Ways to end the text so `findTagEnd` can close it at the very end. */
const QUOTE_CLOSERS: readonly string[] = ['">', '\'>'];
const QUOTE_AND_GT: readonly string[] = ['>', ...QUOTE_CLOSERS];

/** Whether `head` is still open at `offset`: its text up to there, closed by one
 *  of `closers`, ends the tag exactly at that point. A cursor inside a quoted
 *  value would swallow a bare `>`, so the quote closers are tried too; on their
 *  own they tell whether a quote is open at `offset`. Only the head's own text is
 *  copied, so the cost follows the head, not the document. */
function headReaches(text: string, head: OpenHead, offset: number, closers: readonly string[]): boolean {
    const before = text.substring(head.index, offset);
    const from = Math.min(head.nameEnd - head.index, before.length);
    for (const closer of closers) {
        const found = findTagEnd(before + closer, from);
        if (found && found.gt === before.length + closer.length - 1) { return true; }
    }
    return false;
}

// ── Tag pairing ───────────────────────────────────────────────────────────

/** What a Cotton tag is for pairing purposes.
 *  - `open`  — `<c-card>`: waits for a `</c-card>`.
 *  - `close` — `</c-card>`.
 *  - `self`  — `<c-icon />`, and `<c-vars>` however it is written: never has a
 *              partner and never affects the nesting of the tags around it. */
export type TagKind = 'open' | 'close' | 'self';

export interface TagToken {
    kind: TagKind;
    /** Dotted name without the `c-` prefix (`atoms.button`). */
    name: string;
    /** Offset of the `<`. */
    start: number;
    /** Offset of the first character of `name`. */
    nameStart: number;
    /** Offset one past the last character of `name`. */
    nameEnd: number;
    /** Offset one past the closing `>`. */
    end: number;
    /** Index in the scanned array of the unambiguous partner, or `-1`. Filled
     *  by `scanCottonTags`; read it through `findPartner`. */
    partner: number;
}

/** Matches the head of an opening or closing tag, capturing the `c-` prefix as
 *  written. Case-sensitive on purpose: Cotton only recognises lowercase `c-`, so
 *  `<C-Card>` is plain HTML. The one exception is `c-vars`, a reserved word that
 *  cannot be anything else: `scanCottonTags` accepts `<C-vars>` and `<c-VARS>`
 *  as that tag misspelled instead of leaving it as invisible HTML.
 *  Sticky: it is tried at one offset, where the walker found a `<`. */
const PAIRING_HEAD_RE = /<(\/?)([cC]-)([\w.-]+)/y;

/** The name of a Django tag. Lowercase only, straight after `{%`: Django is case
 *  sensitive, and `{%-` is Jinja whitespace control, not Django syntax. */
const DJANGO_TAG_NAME_RE = /\{%\s*([a-z_]\w*)/y;

/** The blocks each branch tag can split. Naming them keeps a stray `{% else %}`
 *  inside, say, a `{% for %}` from cutting it in two. A Map, not an object
 *  literal: template text picks the key, and `{% constructor %}` must not find
 *  something on the prototype. */
const BRANCH_OWNERS: ReadonlyMap<string, readonly string[]> = new Map([
    ['elif', ['if']],
    ['else', ['if', 'ifchanged', 'ifequal', 'ifnotequal']],
    ['empty', ['for']],
]);

/** A Django tag seen outside any Cotton tag head, in source order. */
interface DjangoTag {
    name: string;
    /** An `endX` that closed a real block. */
    realEnd: boolean;
    /** A tag whose `endX` was found, so it opens a block. */
    realBlock: boolean;
    /** Depth of the open-tag stack when this tag was pushed. */
    stackPos: number;
}

/** One thing the walker saw, in source order: a Cotton token (by index into the
 *  token array) or a Django tag. */
type WalkItem = { token: number } | { tag: DjangoTag };

/** Where a closing tag ends: optional whitespace — a newline included — then `>`.
 *  A closing tag carries no attributes, so anything else means it is not one. */
function closingTagEnd(text: string, from: number): number | undefined {
    let i = from;
    while (i < text.length && isSpace(text[i])) { i++; }
    return text[i] === '>' ? i + 1 : undefined;
}

/** What `lexTemplate` read out of a template. Everything is by offset into the
 *  scanned text, so nothing is copied. */
export interface TemplateLex {
    /** Every Cotton tag, in source order, with `partner` still `-1`. */
    tokens: TagToken[];
    /** The scope each token was read in, by token index: `0` for the document,
     *  `n` for the n-th annotation. Tags only pair inside their own scope. */
    scopes: number[];
    /** Django tags seen in the document scope, interleaved with the tokens. */
    items: WalkItem[];
    /** Half-open `[start, end)` ranges whose contents were NOT read as markup:
     *  comments, `<script>`/`<style>` text, `{% verbatim %}`, broken annotations
     *  and the quoted values of plain HTML tags. In source order. */
    ignored: [number, number][];
    /** Every opening head written with a lowercase `c-`, as `findCottonTags`
     *  reports it: the name as written, invalid names included. */
    heads: CottonTag[];
    /** Openings written with a lowercase `c-` and a valid name that never reach a
     *  `>`: a head still being typed, or one the author left open. They are not
     *  tokens, but they are where the cursor is while completion runs. */
    openHeads: OpenHead[];
}

/** An opening head with no end: where it starts and where its name stops. */
export interface OpenHead {
    /** Offset of the `<`. */
    index: number;
    /** Offset one past the last character of the name. */
    nameEnd: number;
}

/** Annotations that are a bare switch: there is no content to read. */
const SWITCH_ANNOTATIONS: ReadonlySet<string> = new Set(['strict', 'ignore-unused']);

/** Zones the lexer skips whole: comments, and `{% verbatim %}`, which Django
 *  prints untouched. */
const IGNORED_BLOCKS: readonly [string, string][] = [
    ...PLAIN_COMMENTS,
    ['{% verbatim %}', '{% endverbatim %}'],
];

/** `<script` or `<style` followed by a boundary, so `<scripted>` is not one. */
const RAW_ELEMENT_RE = /<(script|style)(?=[\s/>])/iy;

/** The head of a plain HTML tag: `<` or `</` and an ASCII letter. Anything else
 *  after a `<` (`a < b`, `<3`) is text. */
const HTML_HEAD_RE = /<\/?[A-Za-z][^\s/>{<"'=]*/y;

/** A factory, not a shared constant: a `/g` regex keeps a mutable `lastIndex`,
 *  and one shared instance would let a nested or concurrent scan corrupt
 *  another's cursor. Same reasoning as the factories in `regex.ts`. */
function rawCloseRe(element: string): RegExp {
    return new RegExp(`</${element}(?=[\\s/>])`, 'gi');
}

/**
 * Where a plain HTML tag ends, given the offset just past its name.
 *
 * Why plain tags are read at all: their quoted values are text, so a
 * `</c-card>` inside `title="…"` must not be taken for a tag. A quote opens a
 * value only right after `=`: anywhere else it is stray punctuation, and an
 * apostrophe in prose never reaches this function. Values are recorded in
 * `ignored`.
 *
 * Returns `undefined` when the head never ends — a `<` outside a value, an
 * unterminated quote or Django block, or no `>` before `limit`. The caller then
 * steps past the `<` and the rest of the document is read normally, which is
 * what keeps `<div title=a>b>` and a half-typed tag from swallowing anything.
 */
function findHtmlHeadEnd(
    text: string, from: number, limit: number, ignored: [number, number][],
): number | undefined {
    const mark = ignored.length;
    let afterEquals = false;
    let i = from;

    while (i < limit) {
        const ch = text[i];
        if (isSpace(ch)) { i++; continue; }

        const afterBlock = skipDjangoBlock(text, i);
        if (afterBlock !== undefined) {
            if (afterBlock >= limit) { break; }
            i = afterBlock;
            afterEquals = false;
            continue;
        }

        if (ch === '"' || ch === '\'') {
            if (!afterEquals) { i++; continue; }
            const close = text.indexOf(ch, i + 1);
            if (close === -1 || close >= limit) { break; }
            ignored.push([i + 1, close]);
            i = close + 1;
            afterEquals = false;
            continue;
        }

        if (ch === '>') { return i + 1; }
        if (ch === '<') { break; }
        afterEquals = ch === '=';
        i++;
    }

    // Values recorded for a head that turned out not to be one are text again.
    ignored.length = mark;
    return undefined;
}

/**
 * Reads a template once, in a single O(n) walk, and says which parts are code.
 *
 * Pairing has to know, for every offset, whether it is markup. The answer lives
 * in one place so any other reader of the template can share it instead of
 * keeping its own list. The walker keeps moving and never recurses; a zone it
 * does not read is jumped over with one `indexOf`.
 *
 * What is NOT read:
 *   - `<!-- -->`, `{% comment %}`, `{% verbatim %}`, and a plain `{# #}` (even
 *     across lines). One left open swallows the rest of the document: better to
 *     lose tags than to read half a comment as code.
 *   - The text of `<script>` and `<style>`, up to the case-insensitive closing
 *     tag (or the end of the document).
 *   - The quoted values of plain HTML tags (see `findHtmlHeadEnd`). Values of
 *     Cotton tags are consumed by `findTagEnd`. Either way a comment marker or a
 *     `{% if %}` inside a value is text.
 *   - Django tags inside any of the above, so they open no block.
 *
 * Annotations (`{# @description|@prop|@slot|@trigger … #}`) are documentation
 * that IS read, but as a scope of their own: their tags pair only with each
 * other, and an unclosed one cannot make the document's pairs ambiguous. Django
 * syntax inside is not interpreted (Django discards the whole `{# #}` unrun), so
 * it opens no block. That guarantee only holds on one line — across lines Django
 * would run the content — so an annotation that does not close on its own line
 * is BROKEN and nothing inside it is read, not even as code: the author fixes the
 * annotation first, then its tags count. The skip ends at the closing `#}` when
 * there is one, and at the end of the line when there is not, so one unclosed
 * annotation does not eat the document the way an unclosed `<!--` does.
 * `@strict` and `@ignore-unused` are switches with no content, so they are
 * skipped whole.
 */
export function lexTemplate(text: string): TemplateLex {
    const tokens: TagToken[] = [];
    const scopes: number[] = [];
    const items: WalkItem[] = [];
    const ignored: [number, number][] = [];
    const heads: CottonTag[] = [];
    const openHeads: OpenHead[] = [];
    const candidate = /[<{]/g;
    const scriptClose = rawCloseRe('script');
    const styleClose = rawCloseRe('style');

    // Inside an annotation the walk is fenced at `limit` (its `#}`) and resumes
    // at `annotationEnd`. Outside one, the fence is the end of the text.
    let scope = 0;
    let scopeCount = 0;
    let limit = text.length;
    let annotationEnd = -1;
    // Once a search for `#}` fails it fails from every later offset too, so
    // many unclosed annotations cost one scan, not one each.
    let noMoreHashClose = false;

    let i = 0;
    while (i < text.length) {
        candidate.lastIndex = i;
        const next = candidate.exec(text);
        if (!next) { break; }
        i = next.index;

        const inAnnotation = annotationEnd !== -1;
        if (inAnnotation && i >= limit) {
            i = annotationEnd;
            scope = 0;
            limit = text.length;
            annotationEnd = -1;
            continue;
        }

        const ch = text[i];

        if (!inAnnotation) {
            let skipped = false;
            for (const [open, close] of IGNORED_BLOCKS) {
                if (open[0] !== ch || !text.startsWith(open, i)) { continue; }
                const closeAt = text.indexOf(close, i + open.length);
                const end = closeAt === -1 ? text.length : closeAt + close.length;
                ignored.push([i, end]);
                i = end;
                skipped = true;
                break;
            }
            if (skipped) { continue; }
        }

        if (ch === '{') {
            // DTL inside an annotation is not interpreted.
            if (inAnnotation) { i++; continue; }

            if (text.startsWith('{#', i)) {
                const closeAt = noMoreHashClose ? -1 : text.indexOf('#}', i + 2);
                if (closeAt === -1) { noMoreHashClose = true; }

                ANNOTATION_HEAD_RE.lastIndex = i;
                const annotation = ANNOTATION_HEAD_RE.exec(text);
                if (!annotation) {
                    const end = closeAt === -1 ? text.length : closeAt + 2;
                    ignored.push([i, end]);
                    i = end;
                    continue;
                }

                const eol = text.indexOf('\n', i);
                const oneLine = closeAt !== -1 && (eol === -1 || closeAt < eol);
                if (!oneLine || SWITCH_ANNOTATIONS.has(annotation[1])) {
                    const end = closeAt !== -1 ? closeAt + 2 : eol === -1 ? text.length : eol;
                    ignored.push([i, end]);
                    i = end;
                    continue;
                }

                scope = ++scopeCount;
                limit = closeAt;
                annotationEnd = closeAt + 2;
                i += 2;
                continue;
            }

            i = readDjango(text, i, items);
            continue;
        }

        if (!inAnnotation) {
            RAW_ELEMENT_RE.lastIndex = i;
            const raw = RAW_ELEMENT_RE.exec(text);
            if (raw) {
                const headEnd = findHtmlHeadEnd(text, i + raw[0].length, limit, ignored);
                if (headEnd === undefined) { i++; continue; }
                const closeRe = raw[1].toLowerCase() === 'script' ? scriptClose : styleClose;
                closeRe.lastIndex = headEnd;
                const closeAt = closeRe.exec(text);
                const contentEnd = closeAt ? closeAt.index : text.length;
                if (contentEnd > headEnd) { ignored.push([headEnd, contentEnd]); }
                i = contentEnd;
                continue;
            }
        }

        PAIRING_HEAD_RE.lastIndex = i;
        const m = PAIRING_HEAD_RE.exec(text);
        if (m) {
            const headEnd = i + m[0].length;
            let name = m[3];
            const opening = m[1] !== '/';
            const valid = isValidTagName(name);

            // An invalid name is not a token, but its head is still consumed
            // whole: a tag inside its values is text, as in any other head.
            if (!valid) {
                const found = opening && m[2] === 'c-' ? findTagEnd(text, headEnd) : undefined;
                if (!found || found.gt >= limit) { i = headEnd; continue; }
                heads.push(headOf(text, m[3], i, headEnd, found));
                i = found.gt + 1;
                continue;
            }

            // Only an opening `c-vars` is forgiven its capitals; the name is then
            // normalised so callers see `vars` and treat it as self-closing, like
            // any `<c-vars>`.
            const misspelledVars = opening && name.toLowerCase() === BUILTIN.VARS;
            if (m[2] === 'c-' || misspelledVars) {
                if (misspelledVars) { name = BUILTIN.VARS; }
                const start = i;
                const nameStart = headEnd - name.length;

                if (!opening) {
                    const end = closingTagEnd(text, headEnd);
                    if (end === undefined || end > limit) { i = headEnd; continue; }
                    items.push({ token: tokens.length });
                    scopes.push(scope);
                    tokens.push({ kind: 'close', name, start, nameStart, nameEnd: headEnd, end, partner: -1 });
                    i = end;
                    continue;
                }

                // The head is consumed whole, so a `{% if %}` inside it is part of
                // the tag, never a block that would split the document.
                const found = findTagEnd(text, headEnd);
                if (!found || found.gt >= limit) {
                    if (opening && m[2] === 'c-') { openHeads.push({ index: start, nameEnd: headEnd }); }
                    i = headEnd;
                    continue;
                }
                // `<c-vars>` only declares props: it has no body, with or without `/`.
                const kind: TagKind = found.selfClosing || name === BUILTIN.VARS ? 'self' : 'open';
                items.push({ token: tokens.length });
                scopes.push(scope);
                tokens.push({ kind, name, start, nameStart, nameEnd: headEnd, end: found.gt + 1, partner: -1 });
                if (m[2] === 'c-') { heads.push(headOf(text, m[3], start, headEnd, found)); }
                i = found.gt + 1;
                continue;
            }
            // `<C-Card>` is plain HTML: fall through so its values are text too.
        }

        HTML_HEAD_RE.lastIndex = i;
        const html = HTML_HEAD_RE.exec(text);
        if (!html) { i++; continue; }
        const htmlEnd = findHtmlHeadEnd(text, i + html[0].length, limit, ignored);
        i = htmlEnd ?? i + 1;
    }

    return { tokens, scopes, items, ignored, heads, openHeads };
}

/** A component's `<c-vars>` declaration, as `findCVars` reads it. */
export interface CVarsDeclaration {
    /** Offset of the `<`. */
    index: number;
    /** Offset of `body` in the source text: one past the tag name. */
    bodyOffset: number;
    /** Everything between the name and the closing `>`, with a self-closing `/`
     *  excluded. `bodyOffset + body.length` is therefore where a new attribute
     *  goes. */
    body: string;
    /** Every attribute in `body`, offsets relative to it. Framework attributes
     *  (`kind: 'other'`) are kept; prop-facing callers skip them. */
    attrs: TagAttribute[];
    selfClosing: boolean;
    /** Offset one past the closing `>`. */
    end: number;
}

/**
 * The `<c-vars>` that declares the component's props: the first one the
 * template lexer reads as markup at document level.
 *
 * Why the lexer and not a search for `<c-vars`: each reader of the declaration
 * used to find it its own way, and each could take the wrong one. A `[^>]*?`
 * body stopped at a `>` inside a value and lost every attribute after it; a
 * comment blanker missed `<script>` text; a bare `indexOf` found an example in
 * a comment. A declaration inside an annotation (`{# @trigger <c-vars …> #}`)
 * is documentation, not this component's props, so only the document scope
 * counts. The capitals are forgiven, as the lexer forgives them (`<C-VARS>`
 * can only mean this tag), so every reader sees the declaration the others do.
 */
export function findCVars(text: string): CVarsDeclaration | undefined {
    const { tokens, scopes } = lexTemplate(text);
    const at = tokens.findIndex((t, i) => t.name === BUILTIN.VARS && t.kind !== 'close' && scopes[i] === 0);
    if (at === -1) { return undefined; }

    const token = tokens[at];
    // The lexer already found this tag's end, so the walk cannot fail here.
    const found = findTagEnd(text, token.nameEnd)!;
    const body = text.substring(token.nameEnd, found.bodyEnd);
    return {
        index: token.start,
        bodyOffset: token.nameEnd,
        body,
        attrs: scanTagAttributes(body),
        selfClosing: found.selfClosing,
        end: token.end,
    };
}

/** The head at `start`, whose name `name` ends at `bodyOffset`, as a `CottonTag`. */
function headOf(text: string, name: string, start: number, bodyOffset: number, found: TagEnd): CottonTag {
    return {
        name,
        body: text.substring(bodyOffset, found.bodyEnd),
        index: start,
        bodyOffset,
        selfClosing: found.selfClosing,
        end: found.gt + 1,
    };
}

/**
 * Every Cotton tag in `text`, in source order, with each tag's partner already
 * resolved so `findPartner` is a lookup.
 *
 * What counts as a token: a head whose name is valid and whose `>` is found
 * (quote- and Django-aware, via `findTagEnd`). A tag still being typed has no
 * `>` yet and is not a token, so it cannot disturb the pairs around it. What
 * `lexTemplate` does not read (comments, raw text, attribute values, broken
 * annotations), and anything inside a `{{ }}` or a `{% %}`, is Django code or
 * prose, not markup.
 *
 * Pairing, in two steps:
 *   1. Per name, within one scope and one Django branch, match closings to
 *      openings like brackets (an annotation is a scope and a branch is a
 *      boundary: see `lexTemplate` and `assignSegments`). An opening nobody
 *      closes, or a closing nobody opens, is an ORPHAN: it is left out of step 2
 *      so a stray `<c-row>` inside a card cannot make the card ambiguous.
 *   2. Across names, a candidate pair is kept only if nothing crosses it. When a
 *      closing arrives while a different tag is still open above its opening
 *      (`<c-a><c-b></c-a></c-b>`), every pair involved is dropped — there is no
 *      way to know which of them the author meant.
 */
export function scanCottonTags(text: string): TagToken[] {
    const { tokens, scopes, items } = lexTemplate(text);
    resolvePartners(tokens, assignSegments(items, tokens.length), scopes);
    return tokens;
}

/** Reads the Django construct at `i` (a `{`) and returns where the walk resumes.
 *  `{{ }}` is opaque; `{% %}` is recorded in `items`. An unterminated opener is
 *  plain text, so a half-typed `{%` cannot swallow the document. */
function readDjango(text: string, i: number, items: WalkItem[]): number {
    const second = text[i + 1];
    if (second !== '%' && second !== '{') { return i + 1; }

    const close = text.indexOf(second === '%' ? '%}' : '}}', i + 2);
    if (close === -1) { return i + 1; }
    const end = close + 2;
    if (second === '{') { return end; }

    DJANGO_TAG_NAME_RE.lastIndex = i;
    const m = DJANGO_TAG_NAME_RE.exec(text);
    if (m && m.index + m[0].length <= close) {
        items.push({ tag: { name: m[1], realEnd: false, realBlock: false, stackPos: -1 } });
    }
    return end;
}

/**
 * Which Django branch each Cotton token sits in, as an id per token.
 *
 * A `{% name %}` is a block only if its `{% endname %}` exists (`{% url %}` and
 * `{% csrf_token %}` never do). That is one stack and no pre-pass: an `endX`
 * looks for `X` on the stack, and anything above it was a simple tag after all.
 * An `endX` with no `X` is stray and ignored, and so are leftovers, so an
 * unclosed `{% if %}` gives its `{% else %}` nothing to split.
 *
 * Each real block starts a new segment, and so does each `elif`/`else`/`empty`
 * inside the block it belongs to (`BRANCH_OWNERS`); the block's end returns to
 * the parent. Branches are boundaries, so only tokens in the same segment may
 * pair.
 */
function assignSegments(items: readonly WalkItem[], count: number): number[] {
    const stack: DjangoTag[] = [];
    // name -> openers of that name currently on the stack, innermost last. Makes
    // "is X open?" a lookup instead of a scan, so a run of stray ends stays O(n).
    const byName = new Map<string, DjangoTag[]>();

    for (const item of items) {
        if (!('tag' in item)) { continue; }
        const tag = item.tag;
        if (tag.name.length > 3 && tag.name.startsWith('end')) {
            const opener = byName.get(tag.name.substring(3))?.at(-1);
            if (!opener) { continue; }
            opener.realBlock = true;
            tag.realEnd = true;
            while (stack.length > opener.stackPos) {
                const dropped = stack.pop()!;
                byName.get(dropped.name)!.pop();
            }
            continue;
        }
        tag.stackPos = stack.length;
        stack.push(tag);
        const same = byName.get(tag.name);
        if (same) { same.push(tag); } else { byName.set(tag.name, [tag]); }
    }

    const segments = new Array<number>(count).fill(0);
    const parents: number[] = [];
    const owners: string[] = [];
    let next = 0;
    let current = 0;

    for (const item of items) {
        if ('token' in item) { segments[item.token] = current; continue; }
        const tag = item.tag;
        if (tag.realEnd) {
            owners.pop();
            current = parents.pop()!;
        } else if (tag.realBlock) {
            parents.push(current);
            owners.push(tag.name);
            current = ++next;
        } else if (BRANCH_OWNERS.get(tag.name)?.includes(owners[owners.length - 1])) {
            current = ++next;
        }
    }
    return segments;
}

function resolvePartners(
    tokens: TagToken[], segments: readonly number[], scopes: readonly number[],
): void {
    // Step 1: per-name bracket matching inside one scope and one branch.
    // `candidate[i]` is the would-be partner.
    const candidate = new Array<number>(tokens.length).fill(-1);
    const openByKey = new Map<string, number[]>();
    for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        const key = `${scopes[i]}\0${segments[i]}\0${t.name}`;
        if (t.kind === 'open') {
            const stack = openByKey.get(key);
            if (stack) { stack.push(i); } else { openByKey.set(key, [i]); }
        } else if (t.kind === 'close') {
            const o = openByKey.get(key)?.pop();
            if (o !== undefined) { candidate[o] = i; candidate[i] = o; }
        }
    }

    // Step 2: keep a candidate only if no other candidate crosses it.
    const bad = new Array<boolean>(tokens.length).fill(false);
    const open: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
        if (candidate[i] === -1) { continue; }
        if (tokens[i].kind === 'open') { open.push(i); continue; }

        const o = candidate[i];
        if (bad[o]) { continue; }
        // Everything above `o` is still waiting for a closing that comes after
        // this one: those pairs interleave with ours.
        let crossed = false;
        for (let top = open.pop(); top !== undefined; top = open.pop()) {
            if (top === o) { break; }
            crossed = true;
            bad[top] = true;
            bad[candidate[top]] = true;
        }
        if (crossed) { continue; }
        tokens[o].partner = i;
        tokens[i].partner = o;
    }
}

/** The unambiguous partner of `tokens[i]`, or `undefined`. */
export function findPartner(tokens: readonly TagToken[], i: number): TagToken | undefined {
    const p = tokens[i]?.partner;
    return p === undefined || p < 0 ? undefined : tokens[p];
}
