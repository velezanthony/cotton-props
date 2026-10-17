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
 *  Exported so callers that locate a tag head with their own pattern (the
 *  `<c-vars>` parity rules match case-insensitively) still share this one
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

/** A factory, not a shared constant: a `/g` regex carries mutable `lastIndex`,
 *  and one shared instance would let a nested or concurrent scan corrupt
 *  another's cursor. Same reasoning as the factories in `regex.ts`. */
function tagHeadRe(): RegExp {
    return /<c-([\w.-]+)/g;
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

/** Cotton annotations live inside `{# ... #}`, so a comment carrying one is a
 *  DEFINITION, not prose. Markup written inside it — `@trigger`'s HTML, a
 *  `description:` that names a component — is a real reference worth resolving,
 *  which is why annotation comments are not skipped. */
const COTTON_ANNOTATION_RE = /^\{#\s*@(?:prop|description|slot|trigger|strict|ignore-unused)\b/;

/** Comment forms whose contents are never Cotton code. `{# #}` is handled
 *  separately because it is also where annotations live. */
const PLAIN_COMMENTS: readonly [string, string][] = [
    ['<!--', '-->'],
    ['{% comment %}', '{% endcomment %}'],
];

/**
 * Half-open `[start, end)` ranges whose contents must not be read as markup.
 *
 * Ranges rather than blanking the text: offsets stay exactly as the caller sees
 * them with no second copy of the document, and `{% comment %}` — which
 * `blankComments()` does not cover — is handled here too.
 */
function commentRanges(text: string): [number, number][] {
    const ranges: [number, number][] = [];

    for (let i = 0; i < text.length;) {
        const ch = text[i];

        if (ch === '{' && text.startsWith('{#', i)) {
            const close = text.indexOf('#}', i + 2);
            const end = close === -1 ? text.length : close + 2;
            // An annotation is a definition; only prose is skipped.
            if (!COTTON_ANNOTATION_RE.test(text.substring(i, end))) { ranges.push([i, end]); }
            i = end;
            continue;
        }

        let matched = false;
        for (const [open, close] of PLAIN_COMMENTS) {
            if (!text.startsWith(open, i)) { continue; }
            const closeIdx = text.indexOf(close, i + open.length);
            // Unterminated: swallow the remainder rather than reading half a
            // comment as markup.
            const end = closeIdx === -1 ? text.length : closeIdx + close.length;
            ranges.push([i, end]);
            i = end;
            matched = true;
            break;
        }
        if (!matched) { i++; }
    }

    return ranges;
}

/**
 * Find every `<c-NAME ...>` opening tag in `text`, quote- and Django-aware.
 *
 * Supersedes scanning with `cottonTagOpenRe()` for any caller that then reads
 * attributes: that regex's `[^>]*?` body silently truncates at the first `>`
 * inside a value, which is exactly what let JavaScript identifiers leak out of
 * `x-data`-style attributes and be reported as props.
 */
export function findCottonTags(text: string): CottonTag[] {
    const tags: CottonTag[] = [];
    const re = tagHeadRe();
    const skip = commentRanges(text);
    let skipAt = 0;

    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
        // Ranges are in source order and so are the matches, so the cursor only
        // moves forward — no rescanning the list per match.
        while (skipAt < skip.length && skip[skipAt][1] <= m.index) { skipAt++; }
        if (skipAt < skip.length && m.index >= skip[skipAt][0]) { continue; }

        const bodyOffset = m.index + m[0].length;
        const found = findTagEnd(text, bodyOffset);
        if (!found) { continue; }

        tags.push({
            name: m[1],
            body: text.substring(bodyOffset, found.bodyEnd),
            index: m.index,
            bodyOffset,
            selfClosing: found.selfClosing,
            end: found.gt + 1,
        });
        re.lastIndex = found.gt + 1;
    }

    return tags;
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

/**
 * Every Cotton tag in `text`, in source order, read in a single walk over the
 * text, with each tag's partner already resolved so `findPartner` is a lookup.
 *
 * What counts as a token: a head whose name is valid and whose `>` is found
 * (quote- and Django-aware, via `findTagEnd`). A tag still being typed has no
 * `>` yet and is not a token, so it cannot disturb the pairs around it. Nothing
 * inside a comment, a `{{ }}` or a `{% %}` is read as a tag: that is Django code
 * or prose, not markup.
 *
 * Pairing, in two steps:
 *   1. Per name, within one Django branch, match closings to openings like
 *      brackets (a branch is a boundary: see `assignSegments`). An opening nobody
 *      closes, or a closing nobody opens, is an ORPHAN: it is left out of step 2
 *      so a stray `<c-row>` inside a card cannot make the card ambiguous.
 *   2. Across names, a candidate pair is kept only if nothing crosses it. When a
 *      closing arrives while a different tag is still open above its opening
 *      (`<c-a><c-b></c-a></c-b>`), every pair involved is dropped — there is no
 *      way to know which of them the author meant.
 */
export function scanCottonTags(text: string): TagToken[] {
    const tokens: TagToken[] = [];
    const items: WalkItem[] = [];
    const skip = commentRanges(text);
    let skipAt = 0;
    const candidate = /[<{]/g;

    let i = 0;
    while (i < text.length) {
        candidate.lastIndex = i;
        const next = candidate.exec(text);
        if (!next) { break; }
        i = next.index;

        // Ranges are in source order and so is the walk, so the cursor only moves
        // forward. A candidate inside a comment is jumped over, never read.
        while (skipAt < skip.length && skip[skipAt][1] <= i) { skipAt++; }
        if (skipAt < skip.length && i >= skip[skipAt][0]) { i = skip[skipAt][1]; continue; }

        if (text[i] === '{') {
            i = readDjango(text, i, items);
            continue;
        }

        PAIRING_HEAD_RE.lastIndex = i;
        const m = PAIRING_HEAD_RE.exec(text);
        if (!m) { i++; continue; }
        const headEnd = i + m[0].length;

        let name = m[3];
        if (!isValidTagName(name)) { i = headEnd; continue; }

        // Only an opening `c-vars` is forgiven its capitals; the name is then
        // normalised so callers see `vars` and treat it as self-closing, like
        // any `<c-vars>`.
        const misspelledVars = m[1] !== '/' && name.toLowerCase() === 'vars';
        if (m[2] === 'C-' && !misspelledVars) { i = headEnd; continue; }
        if (misspelledVars) { name = 'vars'; }

        const start = i;
        const nameStart = headEnd - name.length;

        if (m[1] === '/') {
            const end = closingTagEnd(text, headEnd);
            if (end === undefined) { i = headEnd; continue; }
            items.push({ token: tokens.length });
            tokens.push({ kind: 'close', name, start, nameStart, nameEnd: headEnd, end, partner: -1 });
            i = end;
            continue;
        }

        // The head is consumed whole, so a `{% if %}` inside it is part of the
        // tag, never a block that would split the document.
        const found = findTagEnd(text, headEnd);
        if (!found) { i = headEnd; continue; }
        // `<c-vars>` only declares props: it has no body, with or without `/`.
        const kind: TagKind = found.selfClosing || name === 'vars' ? 'self' : 'open';
        items.push({ token: tokens.length });
        tokens.push({ kind, name, start, nameStart, nameEnd: headEnd, end: found.gt + 1, partner: -1 });
        i = found.gt + 1;
    }

    resolvePartners(tokens, assignSegments(items, tokens.length));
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

function resolvePartners(tokens: TagToken[], segments: readonly number[]): void {
    // Step 1: per-name bracket matching inside one branch. `candidate[i]` is the
    // would-be partner.
    const candidate = new Array<number>(tokens.length).fill(-1);
    const openByKey = new Map<string, number[]>();
    for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        const key = `${segments[i]}\0${t.name}`;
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
