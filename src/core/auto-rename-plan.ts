/**
 * Decides what auto-rename has to edit, from the document as it was BEFORE a
 * change and the change itself.
 *
 * Why the previous document and not the new one: whether a tag has a clear
 * partner cannot be read from the text after the edit, because the edit may be
 * exactly what broke the pair. Typing `<c-b` inside a card leaves the card's
 * closing looking like it belongs to the half-typed tag; before the keystroke
 * it was the card's own, unambiguously. So the rule is "sync only a pair that
 * was clear before", and this module takes the earlier snapshot as input.
 *
 * Everything here is pure: no `vscode` import, no I/O. The shell that listens to
 * the editor lives in `providers/auto-rename-tag.ts`.
 */

import { findPartner, scanCottonTags, TagToken } from './tag-scanner';

/** A change as VS Code reports it: a range of the OLD document and its new text. */
export interface TextChange {
    rangeOffset: number;
    rangeLength: number;
    text: string;
}

/** A replacement to apply, with offsets in the document AFTER the change. */
export interface PlannedEdit {
    offset: number;
    length: number;
    text: string;
}

/** The last clear pair, kept while its name is edited through invalid
 *  intermediate states. Both ranges are `[start, end)` over the current text:
 *  the partner's range covers whatever it holds now, even while the sync that
 *  will rewrite it is still on its way. */
export interface RenameMemory {
    edited: readonly [number, number];
    partner: readonly [number, number];
}

export interface RenamePlan {
    edits: PlannedEdit[];
    /** Offsets in the document after the change, BEFORE `edits` land: the sync
     *  is applied later, possibly after more keystrokes, so the memory has to be
     *  valid in the meantime. Move it through each later change with
     *  `mapMemory`. */
    memory: RenameMemory | undefined;
    /** The scan of `prev`, if one was needed. The caller may cache it. */
    tokens: TagToken[] | undefined;
}

/** The characters a tag name is made of, as the scanner reads them. */
const NAME_TEXT_RE = /^[\w.-]*$/;

function isNameChar(code: number): boolean {
    return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
        || code === 95 || code === 45 || code === 46;
}

/**
 * Cheap look-back: could `offset` sit inside the name of a `<c-` or `</c-`? A
 * keystroke in prose or in an attribute value cannot, and finding that out must
 * not cost a scan of the whole document. This is a necessary condition only; the
 * token lookup decides.
 */
export function mayTouchTagName(text: string, offset: number): boolean {
    let i = offset;
    while (i > 0 && isNameChar(text.charCodeAt(i - 1))) { i--; }
    if (offset - i < 2 || text[i] !== 'c' || text[i + 1] !== '-') { return false; }
    return text[i - 1] === '<' || (text[i - 1] === '/' && text[i - 2] === '<');
}

const within = (c: TextChange, range: readonly [number, number]): boolean =>
    c.rangeOffset >= range[0] && c.rangeOffset + c.rangeLength <= range[1];

/** The token whose name contains the whole range of `c`, by binary search. */
function tokenAround(tokens: readonly TagToken[], c: TextChange): number {
    let lo = 0;
    let hi = tokens.length - 1;
    // The last token starting at or before the change; names never overlap.
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (tokens[mid].nameStart <= c.rangeOffset) { lo = mid + 1; } else { hi = mid - 1; }
    }
    return hi >= 0 && within(c, [tokens[hi].nameStart, tokens[hi].nameEnd]) ? hi : -1;
}

/**
 * The part of a change that actually differs. Some edits rewrite a whole word to
 * change a few letters (`c-atoms.badge` replaced by `c-atoms.icon`, a completion
 * accepted over what was typed): judged by its raw range that touches the `c-`
 * prefix, but what changed is only the name.
 */
function trimChange(text: string, c: TextChange): TextChange {
    if (c.rangeLength === 0 || c.text === '') { return c; }
    const old = text.substring(c.rangeOffset, c.rangeOffset + c.rangeLength);
    let head = 0;
    while (head < old.length && head < c.text.length && old[head] === c.text[head]) { head++; }
    let tail = 0;
    while (tail < old.length - head && tail < c.text.length - head
        && old[old.length - 1 - tail] === c.text[c.text.length - 1 - tail]) { tail++; }
    return {
        rangeOffset: c.rangeOffset + head,
        rangeLength: old.length - head - tail,
        text: c.text.substring(head, c.text.length - tail),
    };
}

/** A name being edited together with the name it must follow. */
interface Group {
    edited: readonly [number, number];
    partner: readonly [number, number];
    changes: TextChange[];
}

/** `text` with `changes` applied to the name at `range`; the changes are in
 *  old coordinates, sorted, and each one lies inside `range`. */
function applyToName(text: string, range: readonly [number, number], changes: readonly TextChange[]): string {
    let out = '';
    let pos = range[0];
    for (const c of changes) {
        out += text.substring(pos, c.rangeOffset) + c.text;
        pos = c.rangeOffset + c.rangeLength;
    }
    return out + text.substring(pos, range[1]);
}

/** Where `offset` lands once every change that ends at or before it is applied.
 *  `skip` leaves out the changes that edit the name starting at `offset` itself:
 *  text typed at the very start of a name belongs to the name, not before it. */
function shift(offset: number, changes: readonly TextChange[], skip: readonly TextChange[] = []): number {
    let out = offset;
    for (const c of changes) {
        if (c.rangeOffset + c.rangeLength > offset) { break; }
        if (!skip.includes(c)) { out += c.text.length - c.rangeLength; }
    }
    return out;
}

/**
 * Plans the rename for one batch of changes (one keystroke, one paste, one
 * multi-cursor edit). `changes` are in the coordinates of `prev.text`.
 *
 * A change is a rename only if it inserts nothing but name characters and its
 * whole range lies inside the name of a tag (ends included, so typing at either
 * edge counts). Then the partner is the one the scanner found in `prev`, or the
 * one in `memory`. Pasting a block, deleting the `c-` and typing in attributes
 * all fail that test, so they sync nothing.
 */
export function planRename(
    prev: { text: string; tokens?: TagToken[] },
    changes: readonly TextChange[],
    memory: RenameMemory | undefined,
): RenamePlan {
    const sorted = changes.map((c) => trimChange(prev.text, c)).sort((a, b) => a.rangeOffset - b.rangeOffset);
    let tokens = prev.tokens;
    const groups = new Map<number, Group>();
    let foreign = false;

    for (const c of sorted) {
        let group: Group | undefined;
        if (NAME_TEXT_RE.test(c.text)) {
            if (memory && within(c, memory.edited)) {
                group = { edited: memory.edited, partner: memory.partner, changes: [] };
            } else if (memory && within(c, memory.partner)) {
                group = { edited: memory.partner, partner: memory.edited, changes: [] };
            } else if (mayTouchTagName(prev.text, c.rangeOffset)) {
                tokens ??= scanCottonTags(prev.text);
                const i = tokenAround(tokens, c);
                const partner = i === -1 ? undefined : findPartner(tokens, i);
                if (i !== -1 && partner) {
                    group = {
                        edited: [tokens[i].nameStart, tokens[i].nameEnd],
                        partner: [partner.nameStart, partner.nameEnd],
                        changes: [],
                    };
                }
            }
        }
        if (!group) { foreign = true; continue; }
        const known = groups.get(group.edited[0]) ?? group;
        groups.set(group.edited[0], known);
        known.changes.push(c);
    }

    const edits: PlannedEdit[] = [];
    for (const g of groups.values()) {
        // The other half was edited in the same batch (two cursors in one pair):
        // the user is already doing the sync, and applying it again would only
        // fight with them.
        if (groups.has(g.partner[0])) { continue; }

        const name = applyToName(prev.text, g.edited, g.changes);
        // `<c->` is not a tag yet: wait for the next letter instead of emptying
        // the partner as well.
        if (name === '' || name === prev.text.substring(g.partner[0], g.partner[1])) { continue; }
        const offset = shift(g.partner[0], sorted);
        edits.push({ offset, length: g.partner[1] - g.partner[0], text: name });
    }
    edits.sort((a, b) => a.offset - b.offset);

    // The memory moves only for a single clear pair edited on its own: any
    // change elsewhere means the user left that tag.
    let next: RenameMemory | undefined;
    const only = groups.size === 1 && !foreign ? [...groups.values()][0] : undefined;
    if (only) {
        const name = applyToName(prev.text, only.edited, only.changes);
        const editedStart = shift(only.edited[0], sorted, only.changes);
        const edited: [number, number] = [editedStart, editedStart + name.length];
        const partnerStart = shift(only.partner[0], sorted);
        const partner: [number, number] = [partnerStart, partnerStart + only.partner[1] - only.partner[0]];
        next = { edited, partner };
    }

    return { edits, memory: next, tokens };
}

/**
 * Moves planned edits through changes that happened after they were planned.
 * An edit that a change overlaps is dropped: it was computed for text that no
 * longer exists, and applying it blindly would damage whatever is there now.
 *
 * With `follow`, an edit whose range the change replaced exactly is kept on the
 * replacement instead. That is how a later sync of the same partner outlives an
 * earlier one landing first: both target the whole name, the newer text wins.
 * Only our own syncs may be followed; a user's edit over the same range is the
 * user's word and must not be overwritten.
 */
export function mapEdits(
    edits: readonly PlannedEdit[], changes: readonly TextChange[], follow = false,
): PlannedEdit[] {
    const sorted = [...changes].sort((a, b) => a.rangeOffset - b.rangeOffset);
    const out: PlannedEdit[] = [];
    for (const e of edits) {
        const end = e.offset + e.length;
        let offset = e.offset;
        let length = e.length;
        let hit = false;
        for (const c of sorted) {
            const cEnd = c.rangeOffset + c.rangeLength;
            if (follow && c.rangeOffset === e.offset && cEnd === end) {
                length = c.text.length;
                break;
            }
            if (cEnd <= e.offset) { offset += c.text.length - c.rangeLength; continue; }
            if (c.rangeOffset >= end) { break; }
            hit = true;
            break;
        }
        if (!hit) { out.push({ offset, length, text: e.text }); }
    }
    return out;
}

/** `range` once `changes` (old coordinates) are applied. A change inside it,
 *  ends included, resizes it; one that straddles an end loses it. */
function mapRange(range: readonly [number, number], changes: readonly TextChange[]): [number, number] | undefined {
    let end = range[1];
    let delta = 0;
    for (const c of [...changes].sort((a, b) => a.rangeOffset - b.rangeOffset)) {
        const cEnd = c.rangeOffset + c.rangeLength;
        const grow = c.text.length - c.rangeLength;
        if (c.rangeOffset >= range[0] && cEnd <= range[1]) { end += grow; continue; }
        if (cEnd <= range[0]) { delta += grow; continue; }
        if (c.rangeOffset >= range[1]) { break; }
        return undefined;
    }
    return [range[0] + delta, end + delta];
}

/** Moves the remembered pair through changes that are not the user's own
 *  keystrokes: our syncs landing. Either range touched in a way that cannot be
 *  followed forgets the pair. */
export function mapMemory(memory: RenameMemory | undefined, changes: readonly TextChange[]): RenameMemory | undefined {
    if (!memory) { return undefined; }
    const edited = mapRange(memory.edited, changes);
    const partner = mapRange(memory.partner, changes);
    return edited && partner ? { edited, partner } : undefined;
}
