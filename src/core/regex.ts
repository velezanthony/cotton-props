/** Escape a string so it can be safely interpolated into a `new RegExp(...)`
 *  pattern. Use this whenever a user- or scanner-supplied tag/prop name has
 *  to be matched literally — dot, plus, etc. are all special otherwise. */
export function escapeRegex(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
