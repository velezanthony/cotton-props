# Change Log

All notable changes to the Cotton Props extension are documented here.

This project adheres to [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- **BREAKING — the settings namespace is now `cottonProps`, not `djangoCottonProps`.** The extension was renamed to Cotton Props in 1.0.0, but its settings kept the old prefix; commands, views, and the manifest had already moved. Nothing migrates automatically: VS Code does not warn about unknown keys, so an old key left in a `settings.json` is silently ignored and the default applies. Rename by hand:
  - `djangoCottonProps.templatePaths` → `cottonProps.templatePaths`
  - `djangoCottonProps.excludePaths` → `cottonProps.excludePaths`
  - `djangoCottonProps.inlayHints.showDefaults` → `cottonProps.inlayHints.showDefaults`
  - `djangoCottonProps.dynamicAttr.showExpressionHint` → `cottonProps.dynamicAttr.showExpressionHint`
  - `djangoCottonProps.diagnostics.missingDescription.severity` → `cottonProps.diagnostics.missingDescription.severity`

### Fixed

- **Auto-rename no longer rewrites the wrong tag.** Renaming a Cotton tag now syncs its other half only when the two were a clear pair before you started typing. Typing a new tag inside a parent, renaming a crossed or orphan tag, renaming a tag whose pair is split by a Django `{% if %}`, or having a `>` inside an attribute value no longer touches another tag's closing. Holding Backspace on a tag name no longer leaves the other half with an old name. Undo restores both halves in a single step.
- **Choosing another component with Tab on an opening tag no longer rewrites the parent's closing tag.** The completion renames both halves only when the tag has a clear pair; with no clear pair it creates an empty `<c-name></c-name>`, keeping any attributes already typed, and never touches an existing closing tag.
- **A component written inside `<script>`, `<style>`, `{% verbatim %}` or an HTML attribute value is no longer counted as a usage.** Those regions are text, so a `<c-card>` there no longer shows up in references, no longer keeps a component from being flagged as unused, and no longer triggers diagnostics.
- **A component written inside a Django `{{ }}` or `{% %}`, inside a comment within a tag, or inside the value of a malformed tag is no longer counted as a usage.** That text is Django code or a value, not markup, so a `<c-card>` there no longer shows up in references, no longer keeps a component from being flagged as unused, and no longer triggers diagnostics.
- **Hover, go to definition and find references no longer fire on text that only looks like a tag.** `class="basic-card"` gave the hover and definition of `card`, and so did a `c-card` inside a comment, a `<script>`, an attribute value or prose.
- **Renaming a component file no longer rewrites mentions that are not usages.** The `c-NAME` inside comments, `<script>`, `<style>`, `{% verbatim %}`, attribute values and prose stays as written, and find references no longer reports `c-NAMEx` or `c-NAME.inner`.
- **Prop completion, value completion, prop hover and signature help find the right tag.** A `<c-x>` inside a comment or an attribute value, or a `>` inside a value, no longer sends them to another tag, and a `<c-` inside a comment or `<script>` no longer offers props.
- **A `>` inside a `<c-vars>` value no longer invents props, and a commented-out `<c-vars>` is no longer taken for the real one.** The component checks and their quick fixes read the same declaration Cotton does.
- **Renaming a prop renames only the prop.** `data-size`, `::size`, the word inside an attribute value, a CSS class like `text-size-lg`, prose and another component's attribute keep their text; only the declaration, the usages and the places where Django reads the variable (`{{ }}`, `{% %}`, `:attr` expressions) change. A multi-line `<c-vars>` can be renamed too. The unused-prop warning no longer counts those mentions as uses.
- **The "Add required prop" quick fix no longer breaks a value that contains `>`.** The prop is added after the last attribute instead of inside the value.
- **`<c-component is="...">` is read the same way everywhere.** Renaming a component, find references, hover and go to definition no longer miss a dispatch after a `>` inside a value, and no longer read one written inside a comment or `<script>`. Find references now counts only a literal `is="card"`, not `:is="card"` or `data-is="card"`.
- **Completion inside `is="..."` works on multi-line tags** and no longer appears inside comments, `<script>` or another attribute's value.
- **A `<c-...>` written inside a comment, `<script>` or an attribute value is no longer highlighted as a tag.**

## [1.0.0] — 2026-09-17

First public release — a complete IntelliSense, validation, and tooling suite for [Django Cotton](https://django-cotton.com/) components in VS Code.

### Autocomplete & hover

- **Tag, prop, and value completion** — components grouped by category with prop docs; props with type/default/required/deprecated badges; allowed values for `select` and `boolean` props.
- **Annotation snippets** — `@description`, `@prop` (text/number/boolean/select/required variants), `@slot`, `@slot:NAME`, `@trigger`, `@strict`.
- **Structured hover docs** — on a tag: description, prop table (type + default), slots, trigger HTML, and an `@strict` chip; on a prop: detail, description, and allowed values.

### Navigation & refactoring

- **Go to Definition**, **Find All References**, and **Outline** symbols for `@prop`/`@slot`/`@trigger`/`@strict`.
- **Rename prop** (F2) propagates across the `@prop` annotation, `<c-vars>`, the template body, and every usage file.
- **Auto-rename tag** — opening/closing pairs stay in sync as you type, bidirectionally and through nesting.
- **Dynamic tag dispatch** (`<c-component is="...">`) understood in all three forms — literal target (full resolution), prefix + interpolation (`is="icons.{{ name }}"`, prefix match), and pure expression (`:is="var"`, intentionally untracked). Multi-line tags work; file renames rewrite literal dispatch values; a refactor converts between direct and dispatch forms.

### Diagnostics (19 rules)

- **Component files** — duplicate `@prop`, `@prop` missing from `<c-vars>`, undocumented props, unused props, default mismatch, bare-attr default, `required` + `default` conflict, type-default mismatch, enum default out of range, dynamic-prefix mismatch, missing `<c-vars>`, missing description.
- **Usage files** — component not found, unknown prop (`@strict`), duplicate prop, deprecated prop, invalid type value, missing required prop, `<c-component>` without `is`.
- **Smart-skip** — type validation is never run on dynamic props (`:prop="var"`) or template expressions (`{{ }}` / `{% %}`).

### Quick fixes

- Document a prop (guessed type) or all missing props; add a required prop or all of them; add to `<c-vars>` (or all missing); sync a `<c-vars>` default; resolve a `required`/`default` conflict; replace an out-of-range value with a valid `<option>`; toggle the `:` dynamic prefix; insert a missing `<c-vars />`; add a missing `| description:""`.

### Sidebar & editor aids

- **Cotton Components explorer** — collapsible category tree with per-item diagnostic counts (`2E 1W`), unused (`U`) badges, and category-level aggregates.
- **Detail panel** — props table, slots, and syntax-highlighted component source (theme-aware).
- **Drag & drop** a component into the editor to paste a full usage block with every prop expanded as a tabstop and defaults pre-filled; plus copy-tag and in-tree search.
- **Signature help**, **inlay hints** (default values), **code lens** (usage counts), **folding** of annotation blocks, **semantic highlighting** of `@prop` annotations, and faded `{{ }}` hints on dynamic `:prop` values.
- **Commands** — Wrap with Component, Extract to Component, Find Extractable Patterns. Status bar shows the component count.

### Configuration

- `djangoCottonProps.templatePaths` — depth-agnostic, multi-app component discovery.
- `djangoCottonProps.excludePaths` — folders skipped entirely, dropped from both the component tree and the usage scan.
- `djangoCottonProps.inlayHints.showDefaults`, `djangoCottonProps.dynamicAttr.showExpressionHint`, `djangoCottonProps.diagnostics.missingDescription.severity`.
- All settings apply **live** — no window reload.

### Quality & security

- **715 automated tests** running in a real VS Code Extension Host.
- Path-traversal guard on Extract to Component; undoable file creation via `WorkspaceEdit`; a scripts-disabled detail webview with a strict Content-Security-Policy and full HTML escaping.
- Surgical sidebar refresh (no full rebuild per keystroke) and parallel-batched workspace scanning for fast activation on large projects.

### Requirements

- VS Code **1.97+**.

### Fixed before release

The extension was feature-complete for months before it reached the Marketplace.
These are the defects found and fixed in that window. No published version ever
carried them, but they are recorded here because they shaped the code that ships
— most were silent: a wrong answer that looked like a right one.


- **A `<c-tag>` written inside a comment is no longer treated as a usage.** Prose mentioning a component — `{# la variable no se puede meter en el atributo del <c-...> #}`, an `<!-- ... -->` note, a `{% comment %}` block — produced real errors on a sentence. `<c-...>` in particular arrived as a component named `...`, because the tag pattern has to allow `.` for `atoms.button`. Annotation comments are the deliberate exception: `{# @prop ... | description:"usa <c-atoms.icon>" #}`, `{# @description ... #}` and `{# @trigger ... #}` are Cotton definitions, so a component named inside one is still resolved — you keep hover and go-to-definition there, and still get told when the docs name a component that no longer exists.
- **A malformed name is reported as malformed.** `<c-...>` now reads `'...' is not a valid component name` instead of `component '...' not found`, which suggested a missing file.
- **A `<c-vars>` written inside a comment no longer shadows the real declaration.** An example in a comment was taken for the declaration, so every parity check against the real one was silently skipped. `{% comment %}` blocks are now recognised as comments too, everywhere comments are blanked.


- **No more phantom props from attribute values.** Attributes are now read by a real scanner (`src/core/tag-scanner.ts`) instead of a regex, which fixes a family of false diagnostics where the contents of an attribute value were tokenized as if they were more attributes:
  - A `>` inside a value — an arrow function, `a > b`, `{% if a > b %}` — truncated the tag body and threw away the closing quote, so every identifier in an `x-data`-style expression became a prop (`Duplicate prop 'this'`).
  - Framework prefixes were unrecognised, so `@click="run('{{ a }}', '{{ b }}')"` and `::value="rows['k' + i]"` had their values walked into (`Duplicate prop 'option'`, `Duplicate prop 'p'`).
  - A Django `{# comment #}` inside a tag body was read as attributes, turning prose into props (`Duplicate prop 'de'`).
- **A phantom attribute can no longer silence a `Missing required prop` warning.** Only prop-shaped attributes count as "passed", so a stray token that happened to share a required prop's name no longer suppressed its warning — a false negative that hid real errors.
- **The rest of the providers stopped inheriting the same defect.** The scanner now backs every reader that had its own attribute regex:
  - **Hover** resolved prop names by scanning one line with an optional-value pattern, so an identifier inside a value offered that prop's docs (`x-data="{ title: 1 }"` on a component with a `title` prop), and a multi-line tag declaration resolved to nothing at all. Both fixed.
  - **The convert-to-dispatch refactor** located the tag head with a `[^>]*?` body, so a `>` in a value ended it early and the action was silently withheld for a cursor past that point.
  - **Dynamic-attribute decorations** were skipped for every `:prop` after a value containing `>`, and for any value holding the opposite quote character (`:label="it's"`). Alpine's `::class` is no longer tinted as a Cotton expression.
  - **`is=` stripping** left the attribute in place when its value contained the opposite quote character, producing a broken tag.
  - **The `<c-vars>` parity rules** (`enum-default-out-of-range`, `dynamic-prefix-mismatch`, `missing-cvars`) read only double-quoted or whitespace-free values, so `<c-vars label='choose size here'>` was walked into and its words became phantom attributes — reported whenever one happened to name another declared prop. A single-quoted default was also reported with its quotes included in the message. These now go through the shared scanner (`findCVarsBody()` + `scanTagAttributes()`), which reads both quote styles, keeps reading past a `>` inside a value, and skips a Django `{# comment #}` written inside the tag — finishing the unification that 1.0.0's c-vars fix intended but missed in two files.
- **Framework attributes are no longer mistaken for props.** `@click`, `::class`, and `x-on:click.away` are passed through by Cotton and are now excluded from prop checks, from `@strict` unknown-prop warnings, from inlay-hint suppression, and from signature-help parameter tracking.
- **The component tree filter no longer disappears when you click a component.** The filter is now view state that outlives the input box: closing the box by any means — `Enter`, `Esc`, or clicking the tree — keeps what is on screen. Previously the input box owned the filter and reverted it on any close it did not recognise as an accept, and since VS Code hides an input box on focus loss, clicking a filtered result silently wiped the filter.

### Changed before release


- **Diagnostics carry a source and a code.** The Problems panel renders the two together as `cotton-props(duplicate-usage-prop)`, so every finding says which extension produced it and which rule fired, and both are filterable. `Duplicate prop` and `Unknown prop` had codes defined but never assigned. Messages no longer repeat the extension's name, since the columns carry it.
- **Clearing the filter is always an explicit act** — the title-bar button, `Escape` with the component tree focused, or emptying the filter box. Nothing clears it behind your back.
- The filter box coalesces keystrokes (120 ms) so typing a word triggers one tree rebuild instead of one per character.
- **One canonical attribute reader.** Diagnostics, inlay hints, signature help, the detail-panel highlighter, and prop rename had each grown their own attribute regex, and each leaked differently. They now share `scanTagAttributes()` / `findCottonTags()`, so a parsing fix lands everywhere at once instead of in one provider.
