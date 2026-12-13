/**
 * Where a template reads one of its variables.
 *
 * A prop is a variable only where Django evaluates code: inside `{{ … }}` and
 * `{% … %}`, and in the expression of a dynamic Cotton attribute
 * (`<c-icon :size="size" />`), which Cotton resolves against the same context.
 * Everywhere else the same word is text that merely looks alike — a CSS class
 * (`text-size-lg`), prose, or another component's attribute name — so neither
 * a rename nor the "unused prop" check may count it. Both ask this module, so
 * what a rename rewrites and what counts as a use never disagree.
 */
import { BUILTIN } from './constants';
import { findTagEnd, lexTemplate, scanTagAttributes } from './tag-scanner';

/** Comment-like blocks Django never evaluates, matched with any spacing so a
 *  `{%comment%}` inside an attribute value, which the lexer does not open, is
 *  skipped as well. */
const SKIPPED_BLOCK_RE = /\{%\s*(comment|verbatim)\b[^%]*%\}/y;

function isWordChar(ch: string | undefined): boolean {
    return ch !== undefined && /\w/.test(ch);
}

/**
 * Whether the lexer's ignored zone `[start, end)` is the quoted value of a plain
 * HTML tag. The lexer skips those so markup inside them is text, but Django
 * still renders them: `class="btn-{{ size }}"` reads the variable. Every other
 * zone (comments, `<script>`/`<style>` text, verbatim) stays unread.
 */
function isAttributeValue(text: string, [start, end]: [number, number]): boolean {
    const quote = text[start - 1];
    if ((quote !== '"' && quote !== '\'') || text[end] !== quote) { return false; }
    // A comment opened right after a quote in prose is still a comment.
    return !['<!--', '{% comment %}', '{% verbatim %}'].some(opener => text.startsWith(opener, start));
}

/**
 * Adds to `out` every reference to `name` in the Django expression
 * `text[start, end)`. `isTag` marks the inside of a `{% %}`, whose first word
 * is the tag's name, not a variable.
 *
 * An identifier equal to `name` is a reference unless it is:
 *   - an attribute of something else (`obj.size`): another object's field;
 *   - a filter name (`x|size`);
 *   - a keyword being bound (`with size=1`, `include … with size=…`): the name
 *     belongs to the inner scope or the included template, not to this prop;
 *   - inside a string literal.
 * `size.label` IS a reference: the lookup starts from the variable.
 */
function collectInExpression(text: string, start: number, end: number, name: string, isTag: boolean, out: Set<number>): void {
    let first = isTag;
    let i = start;
    while (i < end) {
        const ch = text[i];
        if (ch === '"' || ch === '\'') {
            const close = text.indexOf(ch, i + 1);
            i = close === -1 || close >= end ? end : close + 1;
            continue;
        }
        if (!isWordChar(ch)) { i++; continue; }

        let j = i;
        while (j < end && isWordChar(text[j])) { j++; }
        if (!first && text.substring(i, j) === name) {
            let p = i - 1;
            while (p >= start && /\s/.test(text[p])) { p--; }
            const before = p >= start ? text[p] : '';
            const binds = text[j] === '=' && text[j + 1] !== '=';
            if (before !== '.' && before !== '|' && !binds) { out.add(i); }
        }
        first = false;
        i = j;
    }
}

/**
 * Offsets, in ascending order, where the template `text` reads the variable
 * `name` (snake_case, as Django sees it) at or after `from`.
 *
 * Zones come from the shared lexer, so a comment, `<script>`/`<style>` text and
 * `{% verbatim %}` are skipped the way every other reader skips them. A `{# #}`
 * — plain or an annotation — is skipped too: Django discards it unrun, and an
 * annotation's own name is renamed by its own logic, so reading it here would
 * produce an overlapping edit.
 */
export function findVariableReferences(text: string, from: number, name: string): number[] {
    const lex = lexTemplate(text);
    const skipped = lex.ignored.filter(zone => !isAttributeValue(text, zone));
    const out = new Set<number>();

    let zone = 0;
    let i = from;
    while (i < text.length) {
        const at = text.indexOf('{', i);
        if (at === -1) { break; }

        while (zone < skipped.length && skipped[zone][1] <= at) { zone++; }
        if (zone < skipped.length && skipped[zone][0] <= at) {
            i = skipped[zone][1];
            continue;
        }

        const second = text[at + 1];
        if (second === '#') {
            const close = text.indexOf('#}', at + 2);
            i = close === -1 ? text.length : close + 2;
            continue;
        }

        SKIPPED_BLOCK_RE.lastIndex = at;
        const block = SKIPPED_BLOCK_RE.exec(text);
        if (block) {
            const endRe = new RegExp(`\\{%\\s*end${block[1]}\\s*%\\}`, 'g');
            endRe.lastIndex = at + block[0].length;
            const endTag = endRe.exec(text);
            i = endTag ? endTag.index + endTag[0].length : text.length;
            continue;
        }

        if (second !== '{' && second !== '%') { i = at + 1; continue; }
        // An unclosed `{{` or `{%` is not code yet: Django prints it as text.
        const close = text.indexOf(second === '{' ? '}}' : '%}', at + 2);
        if (close === -1) { i = at + 2; continue; }
        collectInExpression(text, at + 2, close, name, second === '%', out);
        i = close + 2;
    }

    // The expression of a dynamic attribute is Django code too. The lexer only
    // reports markup, so a tag in a comment or a value never gets here.
    lex.tokens.forEach((token, k) => {
        if (token.kind === 'close' || lex.scopes[k] !== 0 || token.start < from || token.name === BUILTIN.VARS) { return; }
        // The lexer already found this tag's end, so the walk cannot fail here.
        const bodyEnd = findTagEnd(text, token.nameEnd)!.bodyEnd;
        for (const attr of scanTagAttributes(text.substring(token.nameEnd, bodyEnd))) {
            if (attr.kind !== 'dynamic' || attr.value === undefined || attr.valueOffset === undefined) { continue; }
            const valueStart = token.nameEnd + attr.valueOffset;
            collectInExpression(text, valueStart, valueStart + attr.value.length, name, false, out);
        }
    });

    return [...out].sort((a, b) => a - b);
}
