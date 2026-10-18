/**
 * Narrow Cotton regexes, each with one specific job (semantic-token
 * highlighting, the `<c-component>` dispatch scan).
 * The canonical reader for a `<c-...>` tag and its attributes is
 * `tag-scanner.ts` (`findCottonTags`/`scanTagAttributes`, and `findCVars` for
 * the `<c-vars>` declaration) — reach for that whenever a scan has to survive a
 * `>` or a quote inside an attribute value.
 *
 * Why factories instead of shared constants: regexes with the `/g` flag
 * carry mutable `lastIndex` state. If two providers shared the same
 * RegExp instance, one's mid-iteration `exec()` would corrupt the other's
 * cursor. Factories hand out a fresh instance per call, so the state stays
 * local to the caller.
 *
 * These patterns cross newlines (`[^>]` and `[\s\S]` both match `\n` in
 * JavaScript), so multi-line tag declarations are fine. What a `[^>]` body
 * cannot survive is a `>` inside an attribute value: the tag ends there and
 * every attribute after it is lost. When the value contents matter, use
 * `findTagEnd()`/`findCottonTags()` in `tag-scanner.ts`.
 */

/**
 * Opening tag for the `<c-component>` dispatcher specifically.
 *
 * Capture groups:
 *   [1] — attribute string (multi-line capable, `` if no attrs)
 *
 * Used by `findIsAttributes()` in `is-context.ts`, the shared helper behind the
 * hover and definition dispatch lookups. Two other dispatch-aware call sites
 * bypass it: `references.ts` builds a tag-specific `is="..."` pattern, and
 * `usage-index.ts` reads dispatch sites off `findCottonTags()`.
 */
export function cottonComponentTagOpenRe(): RegExp {
    return /<c-component\b([\s\S]*?)>/g;
}

/**
 * Reference to a Cotton tag — either an opening `<c-NAME` or closing
 * `</c-NAME` lead-in, NOT requiring a closing `>`. Useful for semantic
 * tokens and rename-style scans where we colour the `c-NAME` identifier
 * regardless of attribute structure.
 *
 * Capture groups:
 *   [1] — `c-NAME` (the `c-` prefix is included so callers can highlight it).
 */
export function cottonTagReferenceRe(): RegExp {
    return /<\/?(c-[\w.-]+)/g;
}

// ── Regex helpers ────────────────────────────────────────────────────────

/** Escape a string so it can be safely interpolated into a `new RegExp(...)`
 *  pattern. Use this whenever a user- or scanner-supplied tag/prop name has
 *  to be matched literally — dot, plus, etc. are all special otherwise. */
export function escapeRegex(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
