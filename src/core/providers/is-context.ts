import { BUILTIN } from '../constants';
import { findIsAttribute } from '../dynamic-component';
import { findCottonTags } from '../tag-scanner';

/**
 * One `is`/`:is` attribute located on a `<c-component>` tag. Offsets are
 * expressed relative to whatever text was passed in:
 *   - pass a single line → offsets are column positions on that line.
 *   - pass `document.getText()` → offsets are document-wide, ready for
 *     `document.offsetAt`/`document.positionAt`.
 */
export interface IsAttributeMatch {
    /** Static value inside the quotes — may contain `{{ }}` interpolation. */
    value: string;
    /** Whether the attribute was `:is="..."` (Django expression). */
    expression: boolean;
    /** Whether the value contains Django interpolation. */
    hasInterpolation: boolean;
    /** Offset of the first character of the value. */
    valueStart: number;
    /** Offset one past the last character of the value. */
    valueEnd: number;
    /** Offset of the `<` of the `<c-component>` tag. */
    tagStart: number;
}

const INTERP_RE = /\{\{|\{%/;

/** Find every `is`/`:is` value range on `<c-component>` tags in `text`.
 *  Works for single-line slices and full-document scans alike. */
export function findIsAttributes(text: string): IsAttributeMatch[] {
    const results: IsAttributeMatch[] = [];
    for (const tag of findCottonTags(text)) {
        if (tag.name !== BUILTIN.COMPONENT) { continue; }
        const isAttr = findIsAttribute(tag.body);
        if (!isAttr) { continue; }
        const valueStart = tag.bodyOffset + isAttr.valueOffset;
        results.push({
            value: isAttr.raw,
            expression: isAttr.isExpression,
            hasInterpolation: INTERP_RE.test(isAttr.raw),
            valueStart,
            valueEnd: valueStart + isAttr.raw.length,
            tagStart: tag.index,
        });
    }
    return results;
}

/** The literal `is="tag"` dispatches to `tag`: a prefix names a namespace and
 *  `:is` is an expression, so neither points at one component. */
export function findDispatchesTo(text: string, tag: string): IsAttributeMatch[] {
    return findIsAttributes(text).filter(d => !d.expression && d.value === tag);
}

/** Backwards-compatible alias — kept so call sites that semantically expect
 *  per-line scanning stay self-documenting. */
export const findIsAttributeInLine = findIsAttributes;
export type IsAttributeInLine = IsAttributeMatch;
