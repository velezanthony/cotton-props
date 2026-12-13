import { findCVars } from './tag-scanner';
import type { TagAttribute } from './tag-scanner';
import type { CVar, CVarsBlock, ParsedComponent, PropDefinition, Slot } from './models';

export const PROP_BLOCK_RE = /\{#\s*@prop\s+(.+?)\s*#\}/g;
const FILTER_RE = /^(\w[\w-]*)(?::(?:"([^"]*)"|(\S+)))?$/;
const HEAD_RE = /^(:?[\w-]+):(\w+)(?:\[([^\]]*)\])?$/;
const OPTION_RE = /'([^']*)'/g;
const DESCRIPTION_RE = /\{#\s*@description\s+(.+?)\s*#\}/;
const SLOT_RE = /\{#\s*@slot(?::([\w-]+))?\s*(.*?)\s*#\}/g;
const TRIGGER_RE = /\{#\s*@trigger\s+(.*?)(?:\s*—\s*[^#]*)?\s*#\}/;
// Mirrors the gallery's _ACCEPTS_ATTRS heuristic — three OR alternates so
// any of {{ attrs }}, :attrs="attrs", or attrs="attrs" registers as a hit.
const ACCEPTS_ATTRS_RE = /\{\{\s*attrs\b|:?attrs="attrs"|\battrs="attrs"/;
const VALID_TYPES = ['text', 'number', 'boolean', 'select'];

export function parsePropFilters(body: string): PropDefinition | null {
    const segments = body.split('|').map(s => s.trim());

    const head = segments[0];
    const headMatch = head.match(HEAD_RE);
    if (!headMatch) { return null; }

    const rawName = headMatch[1];
    const rawType = headMatch[2];
    const optsStr = headMatch[3] ?? '';

    const options = optsStr
        ? (optsStr.match(OPTION_RE) ?? []).map(o => o.slice(1, -1))
        : [];

    let defaultValue = '';
    let hasDefault = false;
    let description = '';
    let required = false;
    let deprecated: string | undefined;
    let hidden = false;
    let example = '';

    for (let i = 1; i < segments.length; i++) {
        const m = FILTER_RE.exec(segments[i]);
        if (!m) { continue; }
        const key = m[1];
        const val = m[2] ?? m[3] ?? '';

        switch (key) {
            case 'default':    hasDefault = true; defaultValue = val; break;
            case 'description': description = val; break;
            case 'required':   required = true; break;
            case 'deprecated': deprecated = val; break;
            case 'hidden':     hidden = true; break;
            case 'example':    example = val; break;
        }
    }

    if (hasDefault) { required = false; }

    return {
        name: rawName,
        cleanName: rawName.replace(/^:/, ''),
        type: (VALID_TYPES.includes(rawType) ? rawType : 'text') as PropDefinition['type'],
        options,
        defaultValue,
        hasDefault,
        description,
        isDynamic: rawName.startsWith(':'),
        required,
        deprecated,
        hidden,
        example,
    };
}

/**
 * Returns the prop list a UI consumer (autocomplete, hover, code lens)
 * should show for a component file.
 *
 * Two sources, in priority order:
 *   1. `@prop` annotations — full type/default/required/description info.
 *   2. `<c-vars>` attributes — synthesised as `text` props with defaults
 *      lifted from the attr value, so components that document themselves
 *      with c-vars only (legacy or simple cases) still get IntelliSense.
 *
 * NOTE: this is an IDE-convenience shape. For canonical
 * gallery-equivalent parsing, use `parseComponent()` — it exposes
 * `props` (just @prop) and `cvars` (just <c-vars>) separately so each
 * caller decides how to interpret the dual syntax.
 */
export function parseProps(content: string): PropDefinition[] {
    const props: PropDefinition[] = [];

    for (const match of content.matchAll(PROP_BLOCK_RE)) {
        const prop = parsePropFilters(match[1]);
        if (prop) { props.push(prop); }
    }

    if (props.length > 0) { return props; }

    for (const attr of findCVars(content)?.attrs.filter(declaresProp) ?? []) {
        const value = attr.value;
        props.push({
            name: attr.raw,
            cleanName: attr.name,
            type: 'text',
            options: [],
            defaultValue: value ?? '',
            hasDefault: value !== undefined,
            description: '',
            isDynamic: attr.kind === 'dynamic',
            required: false,
            hidden: false,
            example: '',
        });
    }
    return props;
}

const STRICT_RE = /\{#\s*@strict\s*#\}/;
const IGNORE_UNUSED_RE = /\{#\s*@ignore-unused\b/;

export function isStrictComponent(content: string): boolean {
    return STRICT_RE.test(content);
}

export function hasIgnoreUnused(content: string): boolean {
    return IGNORE_UNUSED_RE.test(content);
}

export function parseDescription(content: string): string {
    const m = DESCRIPTION_RE.exec(content);
    return m ? m[1].trim() : '';
}

function splitSlotBody(body: string): { content: string; description: string } {
    if (body.startsWith('—')) {
        return { content: '', description: body.replace(/^—+/, '').trim() };
    }
    const idx = body.indexOf(' — ');
    if (idx !== -1) {
        return {
            content: body.slice(0, idx).trim(),
            description: body.slice(idx + 3).trim(),
        };
    }
    return { content: body, description: '' };
}

export function parseTrigger(content: string): string {
    const m = TRIGGER_RE.exec(content);
    return m ? m[1].trim() : '';
}

export function detectsAcceptsAttrs(content: string): boolean {
    return ACCEPTS_ATTRS_RE.test(content);
}

/** Whether a `<c-vars>` attribute declares a prop. Framework attributes
 *  (`@click`, `x-on:click`) pass straight through Cotton, so they do not. */
function declaresProp(attr: TagAttribute): boolean {
    return attr.kind !== 'other';
}

function lineOf(source: string, offset: number): number {
    let line = 1;
    for (let i = 0; i < offset; i++) {
        if (source.charCodeAt(i) === 10 /* \n */) { line++; }
    }
    return line;
}

export function parseCVars(content: string): CVarsBlock | null {
    const cvars = findCVars(content);
    if (!cvars) { return null; }

    const attrs: CVar[] = cvars.attrs.filter(declaresProp).map(a => ({
        name: a.raw,
        cleanName: a.name,
        dynamic: a.kind === 'dynamic',
        hasValue: a.value !== undefined,
        value: a.value ?? '',
        line: lineOf(content, cvars.bodyOffset + a.nameOffset),
    }));

    return { line: lineOf(content, cvars.index), attrs };
}

export function parseSlots(content: string): Slot[] {
    const slots: Slot[] = [];
    for (const m of content.matchAll(SLOT_RE)) {
        const { content: slotContent, description } = splitSlotBody(m[2] ?? '');
        slots.push({
            name: m[1] ?? null,
            content: slotContent,
            description,
        });
    }
    return slots;
}

/**
 * Single-pass parse of a Cotton component source. Mirrors the gallery's
 * `AnnotationParser.parse()` — every consumer should prefer this over
 * piecemeal calls so we read the source exactly once per change.
 */
export function parseComponent(content: string): ParsedComponent {
    return {
        props: parseProps(content),
        description: parseDescription(content),
        slots: parseSlots(content),
        trigger: parseTrigger(content),
        cvars: parseCVars(content),
        acceptsAttrs: detectsAcceptsAttrs(content),
        isStrict: isStrictComponent(content),
        ignoreUnused: hasIgnoreUnused(content),
    };
}
