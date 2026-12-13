/**
 * Parsing for django-cotton's dynamic-tag dispatch:
 *
 *     <c-component is="icons.spinner" />
 *     <c-component is="icons.{{ name }}" />
 *     <c-component :is="icon_name" />
 *
 * The `is="..."` form is a quoted string that may contain Django template
 * interpolation (`{{ var }}` / `{% tag %}`). The `:is="..."` form is a
 * Django expression we can't evaluate at edit-time.
 */

import { scanTagAttributes } from './tag-scanner';

export type IsAttribute =
    | { kind: 'literal'; target: string }
    | { kind: 'prefix'; prefix: string }
    | { kind: 'dynamic' };

const INTERP_RE = /\{\{|\{%/;

/**
 * Classify the value of an `is`/`:is` attribute.
 *
 *   is="icons.spinner"       → literal('icons.spinner')
 *   is="icons.{{ name }}"    → prefix('icons.')
 *   is="{{ name }}"          → dynamic
 *   is=""                    → dynamic
 *   :is="anything"           → dynamic   (Django expression, can't resolve)
 */
export function parseIsAttribute(rawValue: string, isExpression: boolean): IsAttribute {
    if (isExpression || !rawValue) {
        return { kind: 'dynamic' };
    }
    const m = INTERP_RE.exec(rawValue);
    if (!m) {
        return { kind: 'literal', target: rawValue };
    }
    const prefix = rawValue.slice(0, m.index);
    if (!prefix) {
        return { kind: 'dynamic' };
    }
    return { kind: 'prefix', prefix };
}

/**
 * Find the `is` / `:is` attribute on a `<c-component>` tag's attribute string
 * (the substring between the tag name and the closing `>`).
 *
 * Returns the value, whether it's the expression form, and the offset of the
 * value's first character relative to the start of the attribute string —
 * callers need that offset to position diagnostics or selection ranges.
 */
export interface IsAttributeMatch {
    raw: string;
    isExpression: boolean;
    /** Offset of the value's first char, relative to the start of `attrsText`. */
    valueOffset: number;
}

export function findIsAttribute(attrsText: string): IsAttributeMatch | undefined {
    // Only a quoted value is a dispatch target, as before the scanner read it.
    const attr = scanTagAttributes(attrsText).find(a =>
        (a.raw === 'is' || a.raw === ':is') && (a.quote === '"' || a.quote === '\''));
    if (attr?.value === undefined || attr.valueOffset === undefined) { return undefined; }
    return { raw: attr.value, isExpression: attr.raw === ':is', valueOffset: attr.valueOffset };
}
