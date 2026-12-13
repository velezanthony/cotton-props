# Tag pairing

Which `</c-NAME>` closes which `<c-NAME>`. Auto-rename, tag completion and,
later, the convert refactor all build on that answer, and it lives in one place:
`scanCottonTags` and `findPartner` in `src/core/tag-scanner.ts`, on top of
`lexTemplate`, which decides what part of a template is markup at all.

Every case below has an ID (`B3`, `E2`…). The tests are named after them —
`src/test/suite/tag-pairing.*.test.ts` for who pairs with whom, and the
auto-rename and completion suites for what each feature does with it. IDs are
stable: a new case gets a new ID, and an existing one is never reused.

> **Planned:** marks behaviour that is specified but not implemented yet —
> mostly new diagnostics and quick fixes. Unless the note says otherwise, the
> **pairing** result of that case is implemented and tested.

## The rule

> **If the pair is clear, help. If it is ambiguous, touch nothing.**

A pair is **clear** when:

1. The opening and the closing have the **same name**.
2. The Cotton tags between them are **properly nested**. **Orphans** in between
   (an opening with no closing anywhere, or a closing with no opening) **do not
   break** the outer pair: they are skipped (D2, D4, E2). **Crossed** tags do
   break it (E1).
3. They are in the **same Django branch** (`{% if %}`, `{% else %}`,
   `{% for %}`…). **Branches are boundaries**: a tag can only pair with another
   tag in its own branch. If it finds none there, it is an orphan (F3, F4).

Plain HTML tags (`<div>`, `<p>`…) do not count for pairing at all. They are
still read, so that their attribute values are known to be text (C8).

Notation:

- `→ <c-x> ↔ </c-x>`: pairing joins that opening with that closing.
- `→ no partner`: **pairing** finds no partner (`findPartner` returns
  `undefined`), so no feature touches **another tag** on its own.
- `|` marks the cursor.

## Alignment with HTML

The VS Code HTML language server, given a closing tag, starts from the
**innermost** opening and walks up to the first one with the same name; the
ones in between are left unclosed. Browsers (HTML5, "any other end tag") do the
same.

| Rule | Browser / VS Code | Cotton Props | |
|---|---|---|---|
| A closing goes with the nearest opening of the same name (A4, I3) | Yes | Yes | same |
| An orphan opening in between does not break the outer pair (E2, D2) | Yes | Yes | same |
| An orphan closing is ignored (E3, D4) | Yes | Yes | same |
| `<!-- -->` comments, and an unclosed one runs to the end (C1, C4) | Yes | Yes | same |
| `<script>`/`<style>` content is text (C6) | Yes | Yes | same |
| Attribute values are text (C8, B1) | Yes | Yes | same |
| A closing with whitespace before the `>` (A8) | Yes | Yes | same |
| **Crossed** `<c-a><c-b></c-a></c-b>` (E1) | Pairs a↔/a; b left open, /b orphan | **Nothing pairs** | on purpose: ambiguous, so touch nothing |
| **`/>` on a normal element** (A2) | Browser **ignores** it (stays open); VS Code: self-closing | Self-closing | on purpose: Cotton compiles it as self-closing before the browser sees it |
| **Case** (A9, I4) | Case-insensitive | Case-sensitive | on purpose: the Cotton compiler only recognises a lowercase `c-` |
| **Unclosed quote** (B6) | Swallows everything up to the next quote | Not a tag | on purpose: do not break the rest of the document |
| **Attributes on a closing** `</c-card x>` (I24) | Accepted (ignored) | **Not a closing**: whitespace only | on purpose |
| **Plain multi-line `{# #}`** (I13) | Django: not a comment, it runs | Comment: ignored | on purpose: only annotations get special treatment |
| **Django branches** (F) | Do not exist | Boundaries | specific to templates |

## A. Basic pairing

**A1. Simple pair**

```html
<c-card>text</c-card>
```

- → `<c-card>` ↔ `</c-card>`

**A2. Self-closing: never has a partner**

```html
<c-icon name="x" />
<c-icon name="x"/>
```

- → both `<c-icon … />` have no partner, and that is not a problem: they are not
  missing anything. They do not alter the nesting of the tags around them either.

**A3. Nested, different names**

```html
<c-card><c-button>Ok</c-button></c-card>
```

- → `<c-card>` ↔ `</c-card>` and `<c-button>` ↔ `</c-button>`

**A4. Nested, the SAME name** (both directions)

```html
<c-box><c-box>inside</c-box></c-box>
```

- → outer `<c-box>` ↔ the **last** `</c-box>`.
- → inner `<c-box>` ↔ the **first** `</c-box>`.
  From a closing it works the same way backwards: the first `</c-box>` → the
  inner `<c-box>`; the last → the outer one.

**A5. Same-name siblings**

```html
<c-item>1</c-item><c-item>2</c-item>
```

- → first `<c-item>` ↔ first `</c-item>`; second `<c-item>` ↔ second
  `</c-item>`. Never crossed.

**A6. Opening across several lines**

```html
<c-button
    variant="primary"
    size="lg"
>Save</c-button>
```

- → `<c-button>` ↔ `</c-button>`

**A7. Names with dots and hyphens**

```html
<c-atoms.chip-group>…</c-atoms.chip-group>
```

- → `<c-atoms.chip-group>` ↔ `</c-atoms.chip-group>`. `atoms.chip-group` ≠
  `atoms.chip`: a name is never confused with its prefix.

**A8. Closing with whitespace**

```html
<c-card>…</c-card >
<c-card>…</c-card
>
```

- → `<c-card>` ↔ `</c-card >` in both cases (it is valid HTML).

**A9. Uppercase prefix**

```html
<C-Card>…</c-card>
```

Cotton writes tags in lowercase, while HTML is case-insensitive. `<C-Card>` is
**not Cotton**, which is also what the Cotton compiler thinks.

- → `<C-Card>`: no pairing, no diagnostics, no completion.
- → `</c-card>` is Cotton and has no opening: an **orphan closing** (D4).

## B. Where a tag ends (the misleading `>`)

**B1. `>` inside a double-quoted value**

```html
<c-button :disabled="count > 3">Ok</c-button>
```

- → `<c-button>` ↔ `</c-button>`. The `>` of `count > 3` does NOT end the tag.

**B2. Single quotes and Alpine**

```html
<c-modal @click='() => open = false' x-data="{ a: b > c }">…</c-modal>
```

- → `<c-modal>` ↔ `</c-modal>`

**B3. `>` inside Django syntax in the tag itself**

```html
<c-card {% if a > b %}highlight{% endif %} title="{{ x|default:'>' }}">…</c-card>
```

- → `<c-card>` ↔ `</c-card>`. Whatever sits between `{% %}`, `{{ }}` and `{# #}`
  is skipped whole. A Django construct inside a tag head is part of the tag: it
  opens no branch (F3).

**B4. `>` in a value of a NESTED tag**

```html
<c-card><c-icon :show="a > b" /></c-card>
```

- → `<c-card>` ↔ `</c-card>`, and `<c-icon … />` still counts as self-closing.

**B5. Unquoted value**

```html
<c-badge count=3>…</c-badge>
```

- → `<c-badge>` ↔ `</c-badge>`. Without quotes, the first `>` does end the tag
  (as HTML says).

**B6. Unclosed quote**

```html
<c-card title="unclosed>text</c-card>
```

- → the opening is **not a tag** (no token is created). Better that than
  swallowing the rest of the document.
- → `</c-card>` is read as a closing, and has no partner.

> **Planned:** a warning "unterminated Cotton opening: unclosed quote" on
> `<c-card`, with **no quick fix** (there is no way to know where the quote
> should have closed). The `</c-card>` is **not** reported as an orphan: its
> opening exists, it is only broken. One warning, the one that points at the
> real problem.

**B7. `/>` inside a value does not make it self-closing**

```html
<c-card title="a/>">…</c-card>
```

- → it is a normal opening → `<c-card>` ↔ `</c-card>`

## C. Zones that are not read

What the scanner does not read as markup, in one place (`lexTemplate`):

| Zone | Example | Tags inside are read? |
|---|---|---|
| HTML comment | `<!-- … -->` | **No** (C1, C4) |
| One-line Django comment | `{# … #}` | **No**, unless it is an annotation (see *Exception*) |
| Django block comment | `{% comment %}…{% endcomment %}` | **No** (C3) |
| Cotton annotation | `{# @prop … #}`, `{# @trigger … #}`… | **Yes**: it documents the component (C5) |
| `<script>` and `<style>` content | `<script>…</script>` | **No** (C6) |
| `{% verbatim %}` | `{% verbatim %}…{% endverbatim %}` | **No** (C7) |
| Attribute values, of Cotton and plain HTML tags | `title="…"` | **No** (C8) |
| Django output and tags, outside tag heads and annotations | `{{ … }}`, `{% … %}` | **No**: they are Django code, not markup |

An unclosed comment, `{% comment %}`, `{% verbatim %}` or plain `{#` swallows
everything after it (C4): better to lose tags than to read half a comment as
code. An unclosed `{{` or `{%` is plain text, so a half-typed one cannot
swallow anything. A Django tag inside any zone that is not read opens no block
(I12).

### Comments that are skipped

**C1. HTML comment**

```html
<c-card><!-- </c-card> --></c-card>
```

- → `<c-card>` ↔ the LAST `</c-card>`. The one inside the comment does not exist.

**C2. Django comment `{# #}`**

```html
<c-card>{# used to be <c-panel> #}</c-card>
```

- → `<c-card>` ↔ `</c-card>`; the `<c-panel>` does not exist.

**C3. `{% comment %}`**

```html
<c-card>{% comment %}<c-old>{% endcomment %}</c-card>
```

- → `<c-card>` ↔ `</c-card>`. The `<c-old>` does not exist, so it is not an
  unclosed opening either.

**C4. Unclosed comment**

```html
<c-card><!-- unclosed </c-card>
```

- → everything from `<!--` on is comment.
- → `<c-card>` has no partner: an **orphan opening** (D2).

### Exception: documentation comments

A `{# #}` that **starts** with one of these reserved words is an annotation: it
documents the component, so what is inside **is read**. It is the list the
scanner (`tag-scanner.ts`) uses and `parser.ts` reads.

| Reserved word | Purpose | Takes content? | Example |
|---|---|---|---|
| `@description` | Component description | **Yes** | `{# @description Main button #}` |
| `@prop` | Documents a prop (type, default, required…) | **Yes** | `{# @prop size:select['sm','lg'] \|default:"sm" #}` |
| `@slot` | Documents the default slot | **Yes** | `{# @slot <c-icon name="star" /> Text #}` |
| `@slot:NAME` | Documents a named slot | **Yes** | `{# @slot:footer <c-button>Ok</c-button> #}` |
| `@trigger` | Usage example | **Yes** | `{# @trigger <c-button>Open</c-button> #}` |
| `@strict` | Marks the component as strict | No, it is a switch | `{# @strict #}` |
| `@ignore-unused` | Do not warn that the component is unused | No, it is a switch | `{# @ignore-unused #}` |

**Annotation content** (the five that take it):

- What the extension reads there is **Cotton components only**. DTL (`{% %}`,
  `{{ }}`) is **not interpreted**: it opens no Django block and does not count
  for pairing. Its delimiters are not a zone either, so a tag written between
  them is still read.
- Why that is safe: Django discards a whole `{# … #}` up to the first `#}`,
  without running anything inside. But **only on one line**: a multi-line
  `{# #}` is not a comment, and its content DOES run (an unclosed `{% if %}`
  would raise `TemplateSyntaxError`). So an annotation that does not close on
  its own line is **broken**, and nothing inside it is read (C5e, I14).
- The content is used by django-cotton-gallery to preview the component. For
  the extension, a component written there is read through the same scanner as
  any other usage: it is identified, validated, and resolved by hover and
  references like any other. Its tags pair **only with tags of the same
  annotation** (C5), and a tag whose `>` falls past the `#}` is not a tag.
- `@strict` and `@ignore-unused` have no content: whatever is written after them
  is not read as components (C5c).

Any other `{# … #}` is a plain comment and is ignored, even with an `@` in the
middle: the reserved word has to come **first**.

> **Planned:** annotation content is meant to be drawn **dimmed**, because it is
> documentation and not code. Today `semantic-tokens.ts` paints the tags the
> shared scanner reads, so a `<c-` inside `<!-- -->` is not painted, but a tag
> inside an annotation is painted like any other. Semantic tokens cannot set
> opacity, so it will be an `opacity` decoration, like
> `dynamic-attr-decorator.ts`. In the same change,
> `semantic-tokens.ts` and `folding.ts` learn the two reserved words they do not
> know yet (`@description`, `@ignore-unused`).

**C5. Cotton annotations `{# @… #}`**

```html
{# @trigger <c-button>Open</c-button> #}
```

- → `<c-button>` ↔ `</c-button>` inside the annotation. Tags inside pair **only
  with each other, never with tags outside**.

```html
<c-card>{# @trigger <c-card>Open #}</c-card>
```

- → the outer `</c-card>` belongs to the outer `<c-card>`. The unclosed `<c-card>`
  of the annotation does not make it ambiguous.

**C5b. A component as the default of a slot**

```html
{# @slot:icon <c-icon name="star" /> #}
{# @slot <c-badge>New</c-badge> Help text #}
```

- → `<c-icon>` is self-closing: no partner. `<c-badge>` ↔ `</c-badge>` inside the
  annotation.

**C5c. Switches: one valid form only**

`@strict` and `@ignore-unused` have **a single valid form**:

```html
{# @strict #}
{# @ignore-unused #}
```

- → Content after a switch is **not read**: the `<c-card>` in
  `{# @strict <c-card> #}` is not a component, and it does not disturb the tags
  around it.

> **Planned:** anything else with those words is a format error:
>
> ```html
> {# @strict <c-card> #}          ← error
> {# @ignore-unused for now #}    ← error
> ```
>
> → an **error diagnostic** ("invalid format") plus a **quick fix** that leaves
> it as `{# @strict #}` / `{# @ignore-unused #}`. A new `DIAG_CODE`, with its
> section in `docs/REFERENCE.md` in both languages.
>
> Today each form fails differently and silently (`parser.ts`):
> `{# @strict <c-card> #}` does **not** make the component strict (`STRICT_RE`
> wants `#}` right after the word), while `{# @ignore-unused for now #}` **is**
> accepted (`IGNORE_UNUSED_RE` only asks for `\b`).

**C5d. DTL inside an annotation**

```html
<c-card>{# @trigger {% if x %}<c-button>Open</c-button> #}</c-card>
```

- → the annotation's `{% if %}` is **not interpreted**: it opens no block.
- → `<c-button>` ↔ `</c-button>` inside the annotation, and `<c-card>` ↔
  `</c-card>` outside, unambiguously.

**C5e. A multi-line annotation is broken**

```html
{# @trigger
   <c-button>Open</c-button> #}
```

For Django, `{# #}` is **one line only**: this is not a comment, and its
content runs.

- → While it is broken, **no component inside is detected** (same rule as I14).
  The skip reaches its closing `#}`, so a tag inside cannot pair with tags outside
  either: in `<c-card>{# @trigger\n</c-card> #}`, the `<c-card>` has no partner.
- → **Annotations only** (the 7 reserved words). A plain multi-line `{# #}` is
  only a comment (I13).

> **Planned:** an **error diagnostic** plus a **quick fix** that joins it into
> one line, after which `<c-button>` ↔ `</c-button>` works as in any annotation
> (C5):
>
> ```html
> {# @trigger <c-button>Open</c-button> #}
> ```
>
> A plain multi-line `{# #}` gets no diagnostic. Goes with the format
> diagnostic of C5c.

### Other zones

**C6. Text inside `<script>` and `<style>`**

```html
<script>const t = `<c-card>`;</script>
```

- → **Ignored**: that `<c-card>` is not a tag. No partner, and it is not an
  orphan. The closing `</script>` is matched case-insensitively, and an unclosed
  `<script>` or `<style>` reads as text to the end of the document.
- → This happens in the common scanner, so it holds for **every** feature: such a
  tag is not a usage either (references, "unused", hover…).

**C7. `{% verbatim %}`**

```html
{% verbatim %}<c-card>{% endverbatim %}
```

Django prints it as is, unprocessed.

- → **Ignored**, like a comment: that `<c-card>` is not a tag, and not an orphan.

**C8. A Cotton tag inside an attribute value**

```html
<c-card><div title="</c-card>">x</div></c-card>
<c-card title="<c-icon name='star' />">…</c-card>
```

- → An attribute value is **text**, on a plain HTML tag or a Cotton one: nothing
  inside is detected as a component.
- → `<c-card>` ↔ the LAST `</c-card>` in the first example; in the second, the
  `<c-icon>` does not exist.

To put a component inside another, use a **named slot**:

```html
<c-card>
  <c-slot name="title"><c-icon name="star" /></c-slot>
</c-card>
```

## D. Half-typed text

**D1. Typing a new tag inside another**

```html
<c-card>
  <p>text</p>
  <c-b|
</c-card>
```

`<c-b` has no `>`: it is **not a tag** (no token is created).

- → `<c-card>` ↔ `</c-card>` intact. Nothing renames `</c-card>`.

**Rule**: while typing, **nothing touches any closing**. The only thing that may
write the closing of a new tag is **completion**, when the item is accepted:

```html
<c-card>
  <p>text</p>
  <c-button></c-button>      ← written by completion, empty
</c-card>
```

- → the `</c-button>` is new; `</c-card>` is still intact.

**D2. A complete opening with no closing**

```html
<c-card>
  <c-button>|
</c-card>
```

- → `<c-button>` has no partner: it is an **orphan** (there is no `</c-button>`).
- → `<c-card>` ↔ `</c-card>`: the orphan in between does not break the pair (E2).
- → Writing `<c-button>` does not touch `</c-card>`: it is not its partner.
- → Django branches are boundaries: a closing in another branch leaves the
  opening an orphan too (F3, F4).

**Completion over an opening with no closing**:

```html
<c-card>
  <c-butto|>
</c-card>
```

- → the item replaces only the name. Once it is in, the tag has no partner, so a
  closing is added: `<c-button></c-button>` (reusing the `>` that was already
  there, not duplicating it).

**Completion never puts anything inside**: there is no way to know what each
component holds, so it does not guess. Only opening and closing, empty.

> **Planned:** a warning "unclosed Cotton component" (warning, NOT error). Its
> hover offers a **quick fix "Close `<c-button>`"** that inserts the closing
> **right after** the opening, with nothing inside:
>
> ```html
> <c-button></c-button>
> ```

**D3. Unclosed opening at the end of the document**

```html
<c-card>text
```

The same case as D2, with nothing around it:

- **Pairing**: `<c-card>` has no partner (`findPartner` → `undefined`).
- **Auto-rename**: editing the name has no closing to sync → touches nothing
  else.
- **Completion**: editing the name and accepting a component, the tag still has
  no partner, so it gets an empty closing:

  ```html
  <c-panel></c-panel>text
  ```

  The `text` stays outside: what goes inside is not guessed.

> **Planned:** the "unclosed Cotton component" warning of D2, whose quick fix
> leaves `<c-card></c-card>text`.

**D4. Orphan closing**

```html
text</c-card>
```

The reverse of D2/D3:

- **Pairing**: `</c-card>` has no partner (`findPartner` → `undefined`).
- **Auto-rename**: editing the closing's name has no opening to sync → touches
  nothing else.
- Django branches are boundaries: an opening in another branch leaves the
  closing an orphan too (F3, F4).

> **Planned:** a warning "orphan Cotton closing" (warning, NOT error), with a
> quick fix that inserts the opening **right before** the closing, with nothing
> inside:
>
> ```html
> text<c-card></c-card>
> ```
>
> The `text` stays outside. It is the D2 diagnostic seen from the other side:
> "orphan Cotton tag".

**D5. Empty or invalid name**

```html
<c->  <c-...>  <c-.a>
```

- → not Cotton tags → they do not count for pairing. A tag inside the value of
  such a head is still text.
- → `findCottonTags` does report an opening head with an invalid name
  (`<c-...>`), so diagnostics can call it malformed instead of "not found".

## E. Badly nested tags

**E1. Crossed**

```html
<c-a><c-b></c-a></c-b>
```

- **Pairing**: none of the four has a partner (there is no clear nesting).
- **Never an orphan**: each tag has a partner by name. An orphan quick fix would
  make it worse in a chain:

  ```html
  <c-a><c-b></c-b></c-a></c-b>     ← the last </c-b> becomes an orphan
  ```

> **Planned:** a warning "`<c-b>` crosses `<c-a>`", in the same family as the
> orphans (D2, D4): **mismatched tags**. **No quick fix**: there is no way to
> know what the author meant, `<c-a><c-b></c-b></c-a>` or
> `<c-a></c-a><c-b></c-b>`. Ambiguous → touch nothing.
>
> | Variant | Message | Quick fix |
> |---|---|---|
> | Orphan (D2, D4) | "`<c-card>` is not closed" / "`</c-card>` has no opening" | Yes: insert the empty partner |
> | Crossed (E1) | "`<c-b>` crosses `<c-a>`" | No: the intent is ambiguous |

**E2. An orphan opening in between**

```html
<c-card><c-row></c-card>
```

- → `<c-row>` is an **orphan** (it has no closing at all).
- → `<c-card>` ↔ `</c-card>`: a **clean pair**, rename works normally.

**Orphan vs. crossed**: `<c-row>` has no closing anywhere → it is skipped. In
E1, `<c-b>` does have a closing, but outside `</c-a>` → that is crossing, and it
does break the pair.

**E3. An orphan closing in between**

```html
<c-card></c-row></c-card>
```

- → `</c-row>` is an **orphan** (it has no opening at all).
- → `<c-card>` ↔ `</c-card>`: a clean pair.

**E4. An orphan next to other pairs**

```html
<c-layout>
  <c-card>…</c-card>
  <c-row>        ← unclosed
</c-layout>
```

- → `<c-card>` ↔ `</c-card>` and `<c-layout>` ↔ `</c-layout>`: both clean.
- → `<c-row>` is an orphan.

## F. Django blocks

**F1. A whole block inside the pair**

With a self-closing tag inside:

```html
<c-card>{% if x %}<c-icon />{% endif %}</c-card>
```

- → `<c-card>` ↔ `</c-card>`. `<c-icon … />` has no partner (it is
  self-closing).

With a normal pair inside:

```html
<c-card>{% if x %}<c-badge>New</c-badge>{% endif %}</c-card>
```

- → `<c-card>` ↔ `</c-card>` and `<c-badge>` ↔ `</c-badge>`, both clean.

**F2. A complete pair in each branch**

```html
{% if a %}<c-x>1</c-x>{% else %}<c-x>2</c-x>{% endif %}
```

- → the `if`'s `<c-x>` ↔ the `if`'s `</c-x>`.
- → the `else`'s `<c-x>` ↔ the `else`'s `</c-x>`.
  They never cross branches (branches are boundaries). `{% elif %}` is a boundary
  too.

**F3. Two openings in two branches and one closing**

```html
{% if a %}<c-x>{% else %}<c-x size="lg">{% endif %}
  content
</c-x>
```

- → Branches are boundaries: neither `<c-x>` has a closing in its branch, and
  `</c-x>` has no opening in its own → **all three are orphans**.

**The correct form**: one tag, with the `if` around the prop:

```html
<c-x {% if not a %}size="lg"{% endif %}>
  content
</c-x>
```

- → `<c-x>` ↔ `</c-x>`, a clean pair (the `{% if %}` inside the tag opens no
  branch, B3).

> **Planned:** the orphan warnings (D2, D4) for the three tags, with **no quick
> fix**: adding empty partners here fixes nothing. The warning pushes towards
> the correct form.

**F3b. The same prop in different branches of an `if`**

Using the correct form of F3, it is normal to put the same prop in each branch:

```html
<c-x {% if a %}size="md"{% else %}size="lg"{% endif %}>content</c-x>
```

Pairing: `<c-x>` ↔ `</c-x>`.

> **Planned:** a prop is a duplicate only if it appears twice on **some possible
> execution path**.
>
> | Case | Duplicate? |
> |---|---|
> | `{% if a %}size="md"{% else %}size="lg"{% endif %}` | **No**: the branches exclude each other |
> | `{% if a %}size="md"{% elif b %}size="lg"{% endif %}` | **No**: same |
> | `size="md" {% if a %}size="lg"{% endif %}` | **Yes**: if `a`, both are there |
> | `{% if a %}size="md" size="lg"{% endif %}` | **Yes**: both in the same branch |
>
> Today `scanTagAttributes` skips the `{% %}` but reads the attributes of every
> branch, so the first case reports **`Duplicate prop 'size'`** as an **error**
> (`duplicate-usage-prop`). The scanner will have to say which branch each
> attribute is in.

**F4. Opening inside the `if`, closing after the `endif`**

```html
{% if a %}<c-x>{% endif %}…</c-x>
```

- → `<c-x>` has no closing in its branch → **orphan opening** (D2).
- → `</c-x>` has no opening in its own → **orphan closing** (D4).

> **Planned:** the orphan warnings, with **no quick fix**, as in F3: the pair is
> split by the `if`, and empty partners do not fix the intent.

**F5. A block with something unbalanced inside the pair**

```html
<c-card>{% if a %}<c-row>{% endif %}</c-card>
```

- → `<c-row>` has no closing in its branch → **orphan opening** (D2).
- → `<c-card>` ↔ `</c-card>`: a clean pair, the orphan does not break it (E2).

> **Planned:** the D2 warning on `<c-row>`, with its quick fix
> (`<c-row></c-row>` inside the `if`).

**F6. `{% for %}` with `{% empty %}`**

```html
{% for i in items %}<c-item>…</c-item>{% empty %}<c-empty />{% endfor %}
```

- → `<c-item>` ↔ `</c-item>`, inside the `for`.
- → `<c-empty />` is **self-closing**, inside the `empty`: no partner, not an
  orphan. `{% empty %}` is a boundary.

**F7. `{% with %}`, `{% block %}` and other blocks closed by `end…`**

- → treated like `if`: a segment with its own level. Nested blocks nest their
  segments: a pair is only valid inside one.

**F8. Tags from libraries** (`{% cache %}…{% endcache %}`, `{% blocktrans %}`…)

- → **any** `{% name %}` that has its `{% endname %}` is a block. Without the
  `end…`, it is a simple tag (`{% url %}`, `{% csrf_token %}`) and opens nothing.

**F9. A pair split across templates (`{% include %}` / `{% extends %}`)**

With `{% include %}`, the opening in one file and the closing in another:

```html
<!-- page.html -->
{% include "header.html" %}
content
{% include "footer.html" %}

<!-- header.html -->
<c-layout title="Home">

<!-- footer.html -->
</c-layout>
```

- → `<c-layout>` in `header.html`: **orphan opening** (D2).
- → `</c-layout>` in `footer.html`: **orphan closing** (D4).

With `{% extends %}`, the opening and the closing in different blocks:

```html
<!-- page.html -->
{% extends "base.html" %}
{% block header %}<c-layout title="Home">{% endblock %}
{% block footer %}</c-layout>{% endblock %}
```

- → Each `{% block %}` is a different branch (F7) → `<c-layout>` and
  `</c-layout>` are **orphans**.

Cotton compiles each template separately, and Django renders each `include` and
each `block` as an independent piece: a pair cannot be split like that.

> **Planned:** the orphan warnings, with **no quick fix**: the fix is to move the
> whole pair to one place, and that cannot be guessed.

## G. Special Cotton tags

**G1. `<c-slot>`**

```html
<c-card><c-slot name="footer">…</c-slot></c-card>
```

- → `<c-card>` ↔ `</c-card>` and `<c-slot>` ↔ `</c-slot>`: they pair like any
  other tag.

**G2. `<c-component is="…">`**

```html
<c-component is="atoms.button">…</c-component>
```

- → `<c-component>` ↔ `</c-component>`, by the name `component`, not by the `is`.

**G3. `<c-vars>` without a slash**

```html
<c-card>
  <c-vars title="x">
  …
</c-card>
```

In the Cotton documentation, `c-vars` is self-closing (`<c-vars … />`). Written
without the `/`, it would count as an unclosed opening and make the `<c-card>`
pair ambiguous. So `<c-vars>` is **always self-closing**, however it is
written.

- → `<c-card>` ↔ `</c-card>`.

## H. What each feature does with the result

### Tag auto-rename

Notation: **before** is the text before the edit; **I type** is what the user
does; **after** is how the document ends up.

**H1. I rename the opening → the closing follows**

```html
before:   <c-card>Hi</c-card>
I type:   change "card" to "panel" in the opening
after:    <c-panel>Hi</c-panel>
```

- → It syncs letter by letter, typing and deleting: `<c-cardx>`…`</c-cardx>`, etc.

**H2. I rename the closing → the opening follows**

```html
before:   <c-card>Hi</c-card>
I type:   change "card" to "panel" in the closing
after:    <c-panel>Hi</c-panel>
```

**H2b. Renaming with a clear pair: only the two names change**

```html
<c-button variant="primary">Save <c-icon name="ok" /></c-button>
```

- → Renaming `button` → `link` edits **only** the opening and the closing.
  Everything inside (attributes, content, nested components) is **not touched**,
  and a nested tag with the same name keeps its own pair:

```html
<c-link variant="primary">Save <c-icon name="ok" /></c-link>
```

**H2c. Renaming and finishing with completion**

```html
<c-butto|>Save</c-butto>     ← auto-rename has been keeping the closing in step
```

- → Accepting `c-button` replaces the opening's name; auto-rename then renames the
  closing, as for any other name change. The tag has a partner, so no closing is
  added:

```html
<c-button>Save</c-button>
```

It works because auto-rename keeps the pair in step with every letter: it never
stops being clear, and while the name passes through states that are not valid
names, the pair is remembered (I1).

**H3. I type a new tag inside another → nothing is touched** (D1, D2)

```html
before:   <c-card>
          </c-card>
I type:   <c-button> inside, by hand
after:    <c-card>
            <c-button>
          </c-card>          ← </c-card> intact
```

**H4. I rename a tag with no clear pair → no other tag is touched**

Orphan (D2, D4, F3, F4):

```html
before:   <c-card><c-row></c-card>
I type:   change "row" to "col"
after:    <c-card><c-col></c-card>      ← </c-card> intact
```

Crossed (E1):

```html
before:   <c-a><c-b></c-a></c-b>
I type:   change "b" to "x" in the opening
after:    <c-a><c-x></c-a></c-b>        ← </c-b> intact
```

**H5. Pasting over the name is renaming too**

```html
before:   <c-card>Hi</c-card>
I type:   select "card" in the opening and paste "panel"
after:    <c-panel>Hi</c-panel>
```

- → It does not matter how the name changes (typed or pasted): if the pair was
**clear**, it is renamed. If it was not, nothing is touched (H4).

What is **not** renaming:

- **Pasting a whole block** that brings its own tags: no existing tag name is
  edited → nothing is touched.
- **Undo / redo** (`Ctrl+Z` / `Ctrl+Y`): they do not trigger auto-rename. Undo
  already restores both edits together (H6); triggering it would fight with
  the undo stack.

**H6. One `Ctrl+Z` undoes both edits**

```html
before:   <c-card>Hi</c-card>
I type:   "card" → "panel" (the closing follows on its own)
after:    <c-panel>Hi</c-panel>
Ctrl+Z:   <c-card>Hi</c-card>         ← opening and closing at once
```

**H7. I delete the `c-` prefix**

```html
before:   <c-card>Hi</c-card>
I type:   change "c-card" to "div" in the opening
after:    <div>Hi</c-card>            ← the closing does not change
```

- → **No sync**. `<div>` is not Cotton any more, and not this extension's
  business. A `</c-card>` orphan is left behind (D4). Typing in the attributes
  does not sync either. A rewrite that keeps the `c-` prefix
  (`c-atoms.badge` → `c-atoms.icon`) is still a name change.

**H8. Multi-cursor**

```html
before:   <c-card>1</c-card>
          <c-card>2</c-card>
I type:   one cursor in each opening, change "card" to "panel" in both
after:    <c-panel>1</c-panel>
          <c-panel>2</c-panel>
```

- → Each cursor is handled on its own, with the same rule.

**H9. Auto-rename keeps the previous state; it is not linked editing**

H2c depends on auto-rename syncing letter by letter **with no configuration**.
Linked editing would only work with `editor.linkedEditing` turned on. So
auto-rename keeps a snapshot of each document, and plans every change against
the text **before** it: whether the pair was clear is a fact about the document
before the keystroke, which may be the very thing that broke it.

- → Names that already disagreed before the edit stay independent:
  `<c-a>x</c-b>`, renaming `a`, does not rewrite `</c-b>`.
- → A pair split by a Django branch is not a pair, whatever the names.

### Converting between `<c-NAME>` and `<c-component is="NAME">`

Today the lightbulb offers the conversion as a refactor
(`src/core/providers/refactor.ts`). It finds the closing with its own matcher
(`findClosingTag`), which is not quote-aware, and it is offered whether the tag
has a clear pair or not.

> **Planned:** everything in H10–H12, plus migrating `refactor.ts` to
> `findPartner`.
>
> **Button in the hover** of the tag. A `CodeAction` has only a title and lives
> in the lightbulb, so the button goes in the hover that already shows the
> props, with a line of help under it. The lightbulb keeps offering it too.
>
> - **Dynamic message**: it carries the component's real name, for **any**
>   component, in both directions.
> - **When the button shows**: the component has to **exist** and be **properly
>   closed** (a clear pair, or self-closing). If it does not exist (I19), is an
>   orphan or is crossed (H11), there is no button.
> - Only the opening and the closing change; attributes and content stay.

**H10. Direct form → dynamic** (Planned)

```html
<c-atoms.badge variant="info">New</c-atoms.badge>
```

Hover:

```text
[Convert to <c-component is="atoms.badge">]
Replaces <c-atoms.badge> with its dynamic form. Only the opening and the
closing change; attributes and content stay.
```

```html
after:    <c-component is="atoms.badge" variant="info">New</c-component>
```

**H10b. Dynamic form → direct** (Planned)

```html
<c-component is="forms.input" name="email" />
```

Hover:

```text
[Convert to <c-forms.input>]
Replaces <c-component is="forms.input"> with its direct form. ...
```

```html
after:    <c-forms.input name="email" />
```

**H10c. `is` without a fixed name → no button** (Planned)

```html
<c-component :is="kind">…</c-component>
<c-component is="{{ kind }}">…</c-component>
```

- → There is no way to know which component to convert to → **no button**.

**H11. No clear pair → no button** (Planned)

```html
<c-card><c-button></c-card>
```

- → `<c-button>` is an orphan: the button shows **neither** in the hover **nor**
  in the lightbulb. Today the lightbulb does offer it, and its matcher could
  rewrite the wrong closing.

**H12. Self-closing → it shows, only the opening changes** (Planned)

```html
before:   <c-icon name="ok" />
hover:    [Convert to <c-component is="icon">]
after:    <c-component is="icon" name="ok" />
```

### Tag completion

Over an existing opening (its `>` already written), a completion item replaces
**only the name**. What happens next is decided **after** the item is applied,
on the document as it is then: auto-rename renames the partner, as for any
other name change, and `closeCompletedTag` adds an empty closing only if the tag
still has no partner (neither a clear one nor one auto-rename is tracking).
Deciding earlier would be deciding too early: the list is requested while the
name may be half-deleted (`<c-atoms.` is not a valid name), auto-rename may
still be bringing the closing in step, and VS Code keeps filtering the same list
as the user types.

Without a `>`, the tag is being written from scratch, and the item writes the
whole empty pair at once (D1).

**H13. Clear pair → both names change and nothing else** (H2b, H2c)

The item renames the opening, auto-rename renames the closing, and no closing
is added.

**H14. No clear pair → an empty closing is added** (D2)

```html
before:   <c-card>
            <c-butto|>
          </c-card>
accept:   c-button
after:    <c-card>
            <c-button></c-button>
          </c-card>          ← </c-card> intact
```

- → The same for crossed tags (E1), and for the built-in tags.

## I. Edge cases

### Renaming

**I1. I delete the whole name and type another**

```html
before:   <c-card>…</c-card>
I type:   delete "card" down to <c-> and type "panel"
after:    <c-panel>…</c-panel>
```

`<c->` is not a tag (D5): at that moment no scan can see the pair. So
auto-rename **remembers the last clear pair** while the name of that same tag
keeps being edited, and the closing is never emptied along the way. It is a very
normal way to rename; it cannot break.

- → The memory follows an edit made in the closing too, and stays valid while the
  sync of the previous keystroke has not landed yet (a held Backspace).
- → A change anywhere else, a space that ends the name, or an undo forgets the
  remembered pair.

**I2. Multi-cursor with both cursors in the same pair**

```html
I type:   one cursor in <c-card> and another in </c-card>, change "card" to "panel"
after:    <c-panel>…</c-panel>
```

- → The names already match after the edit → **nothing is synced** (the change is
  not applied twice).

### Pairing

**I3. Same name nested, one closing short or one too many**

These are **two different examples**. The numbers mark each tag.

Example 1: **two openings and one closing** (one closing short):

```html
<c-a>①  <c-a>②  </c-a>③
```

- → ② ↔ ③: the closing goes with the **nearest** opening.
- → ① is an **orphan**.

Example 2: **one opening and two closings** (one too many):

```html
<c-a>①  </c-a>②  </c-a>③
```

- → ① ↔ ②: the opening takes the **first** closing.
- → ③ is an **orphan**.

The same as VS Code and browsers (see *Alignment with HTML*).

**I4. Capitals in the name**

```html
<c-Card>…</c-Card>
<c-Card>…</c-card>
```

Cotton does not forbid capitals: it turns the name into a path, and `<c-Card>`
looks for `cotton/Card.html`. Files are lowercase (`card.html`), and on Linux
`Card.html` ≠ `card.html` → **it does not exist**.

- → The error `component 'Card' not found` (`COMPONENT_NOT_FOUND`) already shows,
  because `findComponentFile` compares the exact name.
- → **Pairing**: it is a Cotton tag, and names are compared **exactly**. First
  line: `<c-Card>` ↔ `</c-Card>`. Second: different names → both are orphans.

**I5. A stray `</c-vars>`**

G3 says `<c-vars>` is always self-closing, so a `</c-vars>` is a closing that
never has a partner: an **orphan closing**.

> **Planned:** the D4 warning, so that it is seen and removed.

**I6. `c-vars` with capitals**

```html
<c-VARS title="x" />
<C-vars title="x" />
<C-VARS title="x" />
```

- → For pairing, **it is Cotton**: a misspelled `c-vars`. `vars` is a reserved
  word, so there is no possible ambiguity. All three are self-closing, like any
  `<c-vars>` (G3). The exception is only for an opening `vars`: `<C-Card>` stays
  HTML (A9), and `<c-Card>` keeps its name (I4).
- → For usages, `findCottonTags` only counts a lowercase `c-`, with the name as
  written: `<c-VARS>` is reported as a tag named `VARS`, and `<C-vars>` is not a
  usage.

> **Planned:** a diagnostic "`<c-vars>` is lowercase" plus a **quick fix** that
> leaves it as `<c-vars title="x" />`.

**I7. `<c-slot>` and `<c-vars>` inside an annotation**

`<c-slot>` as the content of an annotation:

```html
{# @trigger <c-card><c-slot name="footer">Ok</c-slot></c-card> #}
```

- → `<c-card>` ↔ `</c-card>` and `<c-slot>` ↔ `</c-slot>`, within the
  annotation's scope (C5).

`<c-vars>` inside an annotation:

```html
{# @trigger <c-vars title="x" /> #}
{# @trigger <c-vars title="x"> #}
```

- → Both are **self-closing** (G3): no partner, not orphans.

They are normal tags inside the annotation's scope.

**I8. Two annotations on one line**

```html
{# @slot <c-a> #} {# @trigger </c-a> #}
```

- → **Pairing**: each annotation is its own scope → they do not pair across
  annotations; `<c-a>` and `</c-a>` are orphans.

> **Planned:** a diagnostic with severity **hint** (VS Code's discreet
> suggestion, not a warning: it is more a matter of format than an error), plus
> a **quick fix** that puts each annotation on its own line:
>
> ```html
> {# @slot <c-a> #}
> {# @trigger </c-a> #}
> ```
>
> Goes with the annotation format diagnostics (C5c, C5e).

**I9. `{% if %}` without `{% endif %}`**

F8 says a tag without its `end…` opens nothing. Its `{% else %}` does nothing
either: without a closed `if` there are no branches. An unclosed `if` does not
stop a closed one around it from being a boundary.

**I10. A stray `{% endif %}` or `{% else %}`**

- → **Ignored**. A stray end of another block does not close the enclosing block
  either.

**I11. `{% IF %}` in capitals, and `{%- if -%}`**

- → **Not blocks**. Django is case-sensitive, and `{%-` is not Django syntax. An
  uppercase `{% ENDIF %}` does not close a real block.

**I12. `{% if %}` inside a zone that is not read**

```html
<!-- {% if a %} --> <c-x> <!-- {% endif %} -->
```

Django does run that `if`, but zones that are not read are not read (C).

- → **Blocks are ignored too** inside HTML comments, `<script>`, `<style>` and
  attribute values. It is rare, and the rule stays simple.

### Comments

**I13. A plain multi-line `{# … #}`**

```html
{# used to be
   <c-panel> #}
```

- → **It is only a comment**: ignored. `<c-panel>` does not exist for the
  extension. No diagnostic.
- → The special treatment of C5e is **only** for `{# #}` starting with a reserved
  word (annotations).
- → An accepted difference with Django: Django does run a multi-line `{# #}`, so
  that `<c-panel>` would be rendered. It is a rare case.

**I14. An annotation without its `#}` on the same line**

```html
{# @trigger <c-a>
```

**Rule for broken annotations: first the annotation is fixed, then its
components are detected.**

- → While it is broken, **no component inside is detected**: `<c-a>` does not
  exist (no pairing, no diagnostics, no hover).
- → With no `#}` later in the document, the skip ends at the **end of the line**:
  an unclosed annotation hides nothing but its own line, unlike an unclosed
  `<!--` (C4), which does cross lines in HTML. In
  `<c-card>{# @trigger <c-card>\n</c-card>`, the outer pair is clean.
- → Once properly closed, it is a normal annotation and everything works (C5).

> **Planned:** a **diagnostic** plus a **quick fix** that closes it on the same
> line:
>
> ```html
> {# @trigger <c-a> #}
> ```
>
> Goes with C5c, C5e and I8.

**I15. A comment inside an attribute value**

```html
<c-card title="{# note #} <!-- x -->">…</c-card>
```

- → **The attribute value wins**: it is text (C8), and opens no comment. The same
  holds on plain HTML tags (`<div title="<!-- ">`).

### Where a tag ends

**I16. An opening cut short by another tag**

```html
<c-a x="1" <p>text</p>
```

- → A `<` outside a value **invalidates** the opening (no token). The same
  treatment as B6.

**I17. Malformed HTML around it** (C8 means plain HTML tags are read)

```html
<div title=a>b> text   if a < b   <c-card>…</c-card>
```

- → A plain HTML tag starts with `<` plus a letter; an unquoted value ends at
  whitespace or `>` (B5). `b>` and `a < b` are text. `<c-card>` ↔ `</c-card>`.
- → An HTML head that never ends (`<div class="x <c-card>y</c-card>`) does not
  swallow the document: the pair after it is clean.

### Completion and hover

**I18. Completion with attributes after the cursor**

```html
<c-atoms.butto| size="lg">…</c-atoms.butto>
```

- → The two names are **exact**, even if misspelled: pairing looks at the text,
  not at whether the component exists. So there is a clear pair, and the result
  is a rename: `<c-atoms.button size="lg">…</c-atoms.button>`.
- → Without a partner, a closing is added and **the attributes are kept**:
  `<c-atoms.button size="lg"></c-atoms.button>`.

**I19. A component that does not exist**

```html
<c-does-not-exist>…</c-does-not-exist>
```

It is an **attempt** at a component, and the pair is exact:

- → **Rename**: yes, the opening and the closing stay in step (as in I18).
- → **Diagnostic**: `component 'does-not-exist' not found`
  (`COMPONENT_NOT_FOUND`), which already shows.

> **Planned:** **no convert button**. Converting a component that does not
> exist makes no sense (H10–H12).

### Technical checks

**I20.** CRLF line endings (`</c-card\r\n>`), and the "one line" rule of
annotations with `\r\n`.

**I21.** Tabs and line breaks in `</c-card\t>` (A8).

**I22.** Multibyte characters (accents, emoji) before the tags: offsets are JS
string indices, the ones `document.offsetAt` uses, so they match the editor's.

**I23. Performance.** `findPartner` called tag by tag would be quadratic over a
whole document.

- → Every pair is resolved **in the same pass** of the scanner, and
  `findPartner` is a lookup.
- → Auto-rename only scans when the edit can touch a tag name: a cheap look-back
  for `<c-` or `</c-` rules out every other keystroke, and the tokens of one scan
  are reused.

**I24. A closing allows only whitespace**

```html
<c-card>…</c-card >          ← space: a valid closing
<c-card>…</c-card	>          ← tab: a valid closing
<c-card>…</c-card
>                            ← line break: a valid closing
<c-card>…</c-card class="x"> ← real characters: NOT a closing
```

- → Between the name and the `>` there can only be spaces, tabs or line breaks.
  Any other character means it **is not a closing**: in the last example,
  `<c-card>` is left an orphan.
- → A difference with HTML, on purpose: browsers accept it and ignore the
  attribute.
