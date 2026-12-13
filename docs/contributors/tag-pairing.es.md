# Emparejado de etiquetas

Qué `</c-NOMBRE>` cierra qué `<c-NOMBRE>`. El auto-rename, el autocompletado de
etiquetas y, más adelante, la conversión se apoyan en esa respuesta, y vive en
un solo sitio: `scanCottonTags` y `findPartner` en `src/core/tag-scanner.ts`,
encima de `lexTemplate`, que decide qué parte de una plantilla es marcado y cuál
no.

Cada caso tiene un ID (`B3`, `E2`…). Los tests llevan su nombre:
`src/test/suite/tag-pairing.*.test.ts` para quién se empareja con quién, y las
suites del auto-rename y del autocompletado para lo que hace cada funcionalidad
con ello. Los IDs son estables: un caso nuevo recibe un ID nuevo, y uno que ya
existe no se reutiliza nunca.

> **Previsto:** marca un comportamiento especificado que todavía no está
> implementado, casi siempre diagnósticos y quick fixes nuevos. Salvo que la
> nota diga otra cosa, el resultado del **emparejado** de ese caso sí está
> implementado y tiene test.

## Regla general

> **Si la pareja es clara, se ayuda. Si es ambigua, no se toca nada.**

Una pareja es **clara** cuando:

1. La apertura y el cierre tienen el **mismo nombre**.
2. Las etiquetas Cotton que hay entre ellas están **bien anidadas**. Las
   **huérfanas** de en medio (una apertura sin ningún cierre, o un cierre sin
   ninguna apertura) **no rompen** la pareja de fuera: se saltan (D2, D4, E2).
   Las **cruzadas** sí la rompen (E1).
3. Están en la **misma rama** de Django (`{% if %}`, `{% else %}`,
   `{% for %}`…). **Las ramas son fronteras**: una etiqueta solo puede
   emparejarse con otra de su misma rama. Si no la encuentra ahí, es huérfana
   (F3, F4).

Las etiquetas HTML normales (`<div>`, `<p>`…) no cuentan para el emparejado.
Se leen igualmente, para saber que sus valores de atributo son texto (C8).

Notación:

- `→ <c-x> ↔ </c-x>`: el emparejado une esa apertura con ese cierre.
- `→ sin pareja`: el **emparejado** no encuentra pareja (`findPartner` devuelve
  `undefined`), así que ninguna funcionalidad toca **otra etiqueta** por su
  cuenta.
- `|` marca la posición del cursor.

## Alineación con HTML

El servidor de HTML de VS Code, ante un cierre, empieza por la apertura **más
interna** y sube hasta la primera con el mismo nombre; las de en medio quedan
sin cerrar. Los navegadores (HTML5, «any other end tag») hacen lo mismo.

| Regla | Navegador / VS Code | Cotton Props | |
|---|---|---|---|
| El cierre va con la apertura del mismo nombre más cercana (A4, I3) | Sí | Sí | igual |
| Una apertura huérfana en medio no rompe la pareja de fuera (E2, D2) | Sí | Sí | igual |
| Un cierre huérfano se ignora (E3, D4) | Sí | Sí | igual |
| Comentarios `<!-- -->`, y uno sin cerrar llega hasta el final (C1, C4) | Sí | Sí | igual |
| El contenido de `<script>`/`<style>` es texto (C6) | Sí | Sí | igual |
| Los valores de atributo son texto (C8, B1) | Sí | Sí | igual |
| Cierre con espacios antes del `>` (A8) | Sí | Sí | igual |
| **Cruzadas** `<c-a><c-b></c-a></c-b>` (E1) | Empareja a↔/a; b sin cerrar, /b huérfano | **Ninguna se empareja** | a propósito: ambiguo, así que no se toca |
| **`/>` en un elemento normal** (A2) | Navegador: lo **ignora** (queda abierto). VS Code: autocerrada | Autocerrada | a propósito: Cotton la compila como autocerrada antes de que llegue al navegador |
| **Mayúsculas** (A9, I4) | No distingue | Distingue | a propósito: el compilador de Cotton solo reconoce `c-` en minúscula |
| **Comilla sin cerrar** (B6) | Se come todo hasta la siguiente comilla | No es una etiqueta | a propósito: no romper el resto del documento |
| **Atributos en un cierre** `</c-card x>` (I24) | Se aceptan (se ignoran) | **No es un cierre**: solo espacios en blanco | a propósito |
| **`{# #}` normal de varias líneas** (I13) | Django: no es comentario, se ejecuta | Comentario: se ignora | a propósito: solo las anotaciones tienen trato especial |
| **Ramas de Django** (F) | No existen | Son fronteras | propio de las plantillas |

## A. Emparejado básico

**A1. Pareja simple**

```html
<c-card>texto</c-card>
```

- → `<c-card>` ↔ `</c-card>`

**A2. Autocerrada: nunca tiene pareja**

```html
<c-icon name="x" />
<c-icon name="x"/>
```

- → las dos `<c-icon … />` sin pareja, y no pasa nada: no les falta nada. Tampoco
  alteran el anidado de las que las rodean.

**A3. Anidadas con distinto nombre**

```html
<c-card><c-button>Ok</c-button></c-card>
```

- → `<c-card>` ↔ `</c-card>` y `<c-button>` ↔ `</c-button>`

**A4. Anidadas con el MISMO nombre** (en las dos direcciones)

```html
<c-box><c-box>dentro</c-box></c-box>
```

- → `<c-box>` exterior ↔ el **último** `</c-box>`.
- → `<c-box>` interior ↔ el **primer** `</c-box>`.
  Desde un cierre se busca hacia atrás con la misma lógica: el primer `</c-box>`
- → el `<c-box>` interior; el último → el exterior.

**A5. Hermanas con el mismo nombre**

```html
<c-item>1</c-item><c-item>2</c-item>
```

- → primer `<c-item>` ↔ primer `</c-item>`; segundo `<c-item>` ↔ segundo
  `</c-item>`. Nunca cruzadas.

**A6. Apertura en varias líneas**

```html
<c-button
    variant="primary"
    size="lg"
>Guardar</c-button>
```

- → `<c-button>` ↔ `</c-button>`

**A7. Nombres con puntos y guiones**

```html
<c-atoms.chip-group>…</c-atoms.chip-group>
```

- → `<c-atoms.chip-group>` ↔ `</c-atoms.chip-group>`. `atoms.chip-group` ≠
  `atoms.chip`: no se confunden por prefijo.

**A8. Cierre con espacios**

```html
<c-card>…</c-card >
<c-card>…</c-card
>
```

- → `<c-card>` ↔ `</c-card >` en los dos casos (es HTML válido).

**A9. Prefijo en mayúsculas**

```html
<C-Card>…</c-card>
```

Cotton escribe las etiquetas en minúscula, pero HTML no distingue entre
mayúsculas y minúsculas. `<C-Card>` **no es Cotton**, que es también lo que
piensa el compilador de Cotton.

- → `<C-Card>`: ni emparejado, ni diagnósticos, ni autocompletado.
- → `</c-card>` sí es Cotton y no tiene apertura: **cierre huérfano** (D4).

## B. Dónde termina una etiqueta (el `>` engañoso)

**B1. `>` dentro de un valor con comillas dobles**

```html
<c-button :disabled="count > 3">Ok</c-button>
```

- → `<c-button>` ↔ `</c-button>`. El `>` de `count > 3` NO cierra la etiqueta.

**B2. Comillas simples y Alpine**

```html
<c-modal @click='() => open = false' x-data="{ a: b > c }">…</c-modal>
```

- → `<c-modal>` ↔ `</c-modal>`

**B3. `>` dentro de Django en la propia etiqueta**

```html
<c-card {% if a > b %}highlight{% endif %} title="{{ x|default:'>' }}">…</c-card>
```

- → `<c-card>` ↔ `</c-card>`. Lo que va entre `{% %}`, `{{ }}` y `{# #}` se salta
  entero. Lo de Django dentro de la cabecera de una etiqueta es parte de la
  etiqueta: no abre ninguna rama (F3).

**B4. `>` en un valor de una etiqueta ANIDADA**

```html
<c-card><c-icon :show="a > b" /></c-card>
```

- → `<c-card>` ↔ `</c-card>`, y `<c-icon … />` sigue contando como autocerrada.

**B5. Valor sin comillas**

```html
<c-badge count=3>…</c-badge>
```

- → `<c-badge>` ↔ `</c-badge>`. Sin comillas, el primer `>` sí cierra la
  etiqueta (es lo que dice HTML).

**B6. Comilla sin cerrar**

```html
<c-card title="sin cerrar>texto</c-card>
```

- → la apertura **no es una etiqueta** (no se crea ningún token). Mejor eso que
  tragarse el resto del documento.
- → `</c-card>` se lee como cierre, y no tiene pareja.

> **Previsto:** un aviso «apertura Cotton sin terminar: comilla sin cerrar»
> (warning) sobre `<c-card`, **sin quick fix** (no se sabe dónde debía cerrarse
> la comilla). El `</c-card>` **no** se avisa como huérfano: su apertura existe,
> solo está rota. Un solo aviso, el que apunta al problema real.

**B7. `/>` dentro de un valor no la convierte en autocerrada**

```html
<c-card title="a/>">…</c-card>
```

- → es una apertura normal → `<c-card>` ↔ `</c-card>`

## C. Zonas que no se leen

Lo que el escáner no lee como marcado, en un solo sitio (`lexTemplate`):

| Zona | Ejemplo | ¿Se leen las etiquetas de dentro? |
|---|---|---|
| Comentario HTML | `<!-- … -->` | **No** (C1, C4) |
| Comentario de Django de una línea | `{# … #}` | **No**, salvo que sea una anotación (ver *Excepción*) |
| Comentario de Django de bloque | `{% comment %}…{% endcomment %}` | **No** (C3) |
| Anotación Cotton | `{# @prop … #}`, `{# @trigger … #}`… | **Sí**: es documentación del componente (C5) |
| Contenido de `<script>` y `<style>` | `<script>…</script>` | **No** (C6) |
| `{% verbatim %}` | `{% verbatim %}…{% endverbatim %}` | **No** (C7) |
| Valores de atributo, de etiquetas Cotton y HTML | `title="…"` | **No** (C8) |
| Salida y etiquetas de Django, fuera de cabeceras y anotaciones | `{{ … }}`, `{% … %}` | **No**: es código de Django, no marcado |

Un comentario, un `{% comment %}`, un `{% verbatim %}` o un `{#` normal sin
cerrar se come todo lo que viene detrás (C4): mejor perder etiquetas que leer
medio comentario como código. Un `{{` o un `{%` sin cerrar es texto, así que uno
a medio escribir no se traga nada. Una etiqueta de Django dentro de una zona que
no se lee no abre ningún bloque (I12).

### Comentarios que se ignoran

**C1. Comentario HTML**

```html
<c-card><!-- </c-card> --></c-card>
```

- → `<c-card>` ↔ el ÚLTIMO `</c-card>`. El de dentro del comentario no existe.

**C2. Comentario de Django `{# #}`**

```html
<c-card>{# antes era <c-panel> #}</c-card>
```

- → `<c-card>` ↔ `</c-card>`; el `<c-panel>` no existe.

**C3. `{% comment %}`**

```html
<c-card>{% comment %}<c-old>{% endcomment %}</c-card>
```

- → `<c-card>` ↔ `</c-card>`. El `<c-old>` no existe, así que no cuenta como una
  apertura sin cerrar.

**C4. Comentario sin cerrar**

```html
<c-card><!-- sin cerrar </c-card>
```

- → todo lo que hay a partir de `<!--` es comentario.
- → `<c-card>` sin pareja: **apertura huérfana** (D2).

### Excepción: comentarios de documentación

Un `{# #}` que **empieza** por una de estas palabras reservadas es una
anotación: documenta el componente, así que lo que hay dentro **se lee**. Es la
lista que usa el escáner (`tag-scanner.ts`) y la que lee `parser.ts`.

| Palabra reservada | Para qué sirve | ¿Admite contenido? | Ejemplo |
|---|---|---|---|
| `@description` | Descripción del componente | **Sí** | `{# @description Botón principal #}` |
| `@prop` | Documenta un prop (tipo, default, required…) | **Sí** | `{# @prop size:select['sm','lg'] \|default:"sm" #}` |
| `@slot` | Documenta el slot por defecto | **Sí** | `{# @slot <c-icon name="star" /> Texto #}` |
| `@slot:NOMBRE` | Documenta un slot con nombre | **Sí** | `{# @slot:footer <c-button>Ok</c-button> #}` |
| `@trigger` | Ejemplo de uso | **Sí** | `{# @trigger <c-button>Abrir</c-button> #}` |
| `@strict` | Marca el componente como estricto | No, es un interruptor | `{# @strict #}` |
| `@ignore-unused` | No avisar de que el componente no se usa | No, es un interruptor | `{# @ignore-unused #}` |

**Contenido de las anotaciones** (las cinco que lo admiten):

- Lo que la extensión lee ahí son **solo componentes Cotton**. El DTL (`{% %}`,
  `{{ }}`) **no se interpreta**: no abre bloques de Django ni cuenta para el
  emparejado. Sus delimitadores tampoco son una zona, así que una etiqueta
  escrita entre ellos se sigue leyendo.
- Por qué es seguro: Django descarta un `{# … #}` entero hasta el primer `#}`,
  sin ejecutar nada de dentro. Pero **solo si es de una línea**: un `{# #}` de
  varias líneas no es un comentario y su contenido SÍ se ejecuta (y un
  `{% if %}` sin cerrar daría `TemplateSyntaxError`). Por eso una anotación que
  no se cierra en su propia línea está **rota**, y no se lee nada de dentro
  (C5e, I14).
- Quien usa el contenido es django-cotton-gallery, para previsualizar el
  componente. Para la extensión, un componente escrito ahí se lee con el mismo
  escáner que cualquier otro uso: se identifica, se valida, y el hover y las
  referencias lo resuelven como a cualquier otro. Sus etiquetas se emparejan
  **solo con las de la misma anotación** (C5), y una etiqueta cuyo `>` queda
  detrás del `#}` no es una etiqueta.
- En `@strict` e `@ignore-unused` no hay contenido: lo que se escriba detrás no
  se lee como componentes (C5c).

Cualquier otro `{# … #}` es un comentario normal y se ignora, aunque lleve una
`@` en medio: la palabra reservada tiene que ir **al principio**.

> **Previsto:** el contenido de las anotaciones se pintará **opaco**, porque es
> documentación y no código. Hoy `semantic-tokens.ts` pinta las etiquetas que
> lee el escáner compartido, así que una `<c-` dentro de `<!-- -->` no se pinta,
> pero una etiqueta dentro de una anotación se pinta como cualquier otra. Los
> semantic tokens no permiten opacidad, así que irá
> con una decoración `opacity`, como `dynamic-attr-decorator.ts`. En el mismo
> cambio, `semantic-tokens.ts` y `folding.ts` aprenden las dos palabras
> reservadas que aún no conocen (`@description`, `@ignore-unused`).

**C5. Anotaciones Cotton `{# @… #}`**

```html
{# @trigger <c-button>Abrir</c-button> #}
```

- → `<c-button>` ↔ `</c-button>` dentro de la anotación. Las etiquetas de dentro
  se emparejan **solo entre ellas, nunca con las de fuera**.

```html
<c-card>{# @trigger <c-card>Abrir #}</c-card>
```

- → el `</c-card>` de fuera es de la `<c-card>` de fuera. El `<c-card>` sin
  cerrar de la anotación no lo hace ambiguo.

**C5b. Componente como valor por defecto de un slot**

```html
{# @slot:icon <c-icon name="star" /> #}
{# @slot <c-badge>Nuevo</c-badge> Texto de ayuda #}
```

- → `<c-icon>` es autocerrada: sin pareja. `<c-badge>` ↔ `</c-badge>` dentro de
  la anotación.

**C5c. Interruptores: un único formato válido**

`@strict` e `@ignore-unused` tienen **un solo formato válido**:

```html
{# @strict #}
{# @ignore-unused #}
```

- → Lo que va detrás de un interruptor **no se lee**: el `<c-card>` de
  `{# @strict <c-card> #}` no es un componente, y no altera las etiquetas de
  alrededor.

> **Previsto:** cualquier otra cosa con esas palabras es un error de formato:
>
> ```html
> {# @strict <c-card> #}          ← error
> {# @ignore-unused por ahora #}  ← error
> ```
>
> → **diagnóstico de error** («formato no válido») + **quick fix** que lo deja
> en `{# @strict #}` / `{# @ignore-unused #}`. Un `DIAG_CODE` nuevo, con su
> sección en `docs/REFERENCE.md` en los dos idiomas.
>
> Hoy cada forma falla distinto y en silencio (`parser.ts`):
> `{# @strict <c-card> #}` **no** deja el componente estricto (`STRICT_RE` exige
> `#}` justo detrás), mientras que `{# @ignore-unused por ahora #}` **sí** se
> acepta (`IGNORE_UNUSED_RE` solo pide `\b`).

**C5d. DTL dentro de una anotación**

```html
<c-card>{# @trigger {% if x %}<c-button>Abrir</c-button> #}</c-card>
```

- → el `{% if %}` de la anotación **no se interpreta**: no abre ningún bloque.
- → `<c-button>` ↔ `</c-button>` dentro de la anotación, y `<c-card>` ↔
  `</c-card>` fuera, sin ambigüedad.

**C5e. Anotación de varias líneas: está rota**

```html
{# @trigger
   <c-button>Abrir</c-button> #}
```

Para Django, `{# #}` es **de una sola línea**: esto no es un comentario y su
contenido se ejecuta.

- → Mientras esté rota, **no se detecta ningún componente** de dentro (misma
  regla que I14). El salto llega hasta su `#}`, así que una etiqueta de dentro
  tampoco puede emparejarse con las de fuera: en
  `<c-card>{# @trigger\n</c-card> #}`, el `<c-card>` no tiene pareja.
- → **Solo para anotaciones** (las 7 palabras reservadas). Un `{# #}` normal de
  varias líneas es solo un comentario (I13).

> **Previsto:** **diagnóstico de error** + **quick fix** que la junta en una
> línea; a partir de ahí `<c-button>` ↔ `</c-button>` funciona como en
> cualquier anotación (C5):
>
> ```html
> {# @trigger <c-button>Abrir</c-button> #}
> ```
>
> Un `{# #}` normal de varias líneas no da diagnóstico. Va con el diagnóstico de
> formato de C5c.

### Otras zonas

**C6. Texto dentro de `<script>` y `<style>`**

```html
<script>const t = `<c-card>`;</script>
```

- → **Se ignora**: ese `<c-card>` no es una etiqueta. Sin pareja, y no es
  huérfana. El `</script>` de cierre se busca sin distinguir mayúsculas, y un
  `<script>` o `<style>` sin cerrar se lee como texto hasta el final del
  documento.
- → Se hace en el escáner común, así que vale para **todas** las
  funcionalidades: esa etiqueta tampoco es un uso (referencias, «sin usar»,
  hover…).

**C7. `{% verbatim %}`**

```html
{% verbatim %}<c-card>{% endverbatim %}
```

Django lo saca tal cual, sin procesar.

- → **Se ignora**, como un comentario: ese `<c-card>` no es una etiqueta, ni
  huérfana.

**C8. Etiqueta Cotton dentro del valor de un atributo**

```html
<c-card><div title="</c-card>">x</div></c-card>
<c-card title="<c-icon name='star' />">…</c-card>
```

- → Un valor de atributo es **texto**, sea de una etiqueta HTML o Cotton: lo que
  haya dentro **no se detecta** como componente.
- → `<c-card>` ↔ el ÚLTIMO `</c-card>` en el primer ejemplo; en el segundo, el
  `<c-icon>` no existe.

Para meter un componente dentro de otro está el **slot con nombre**:

```html
<c-card>
  <c-slot name="title"><c-icon name="star" /></c-slot>
</c-card>
```

## D. Texto a medio escribir

**D1. Escribiendo una etiqueta nueva dentro de otra**

```html
<c-card>
  <p>texto</p>
  <c-b|
</c-card>
```

`<c-b` no tiene `>`: **no es una etiqueta** (no se crea ningún token).

- → `<c-card>` ↔ `</c-card>` intacto. Nada renombra `</c-card>`.

**Regla**: mientras se escribe, **nadie toca ningún cierre**. Lo único que puede
escribir el cierre de una etiqueta nueva es el **autocompletado**, al aceptar
el elemento:

```html
<c-card>
  <p>texto</p>
  <c-button></c-button>      ← lo inserta el autocompletado, vacío
</c-card>
```

- → el `</c-button>` es nuevo; `</c-card>` sigue intacto.

**D2. Apertura completa sin cierre**

```html
<c-card>
  <c-button>|
</c-card>
```

- → `<c-button>` sin pareja: es **huérfana** (no hay `</c-button>`).
- → `<c-card>` ↔ `</c-card>`: la huérfana de en medio no rompe la pareja (E2).
- → Escribir `<c-button>` no toca `</c-card>`: no es su pareja.
- → Las ramas de Django son fronteras: si el cierre está en otra rama, también es
  huérfana (F3, F4).

**Autocompletado sobre una apertura sin cierre**:

```html
<c-card>
  <c-butto|>
</c-card>
```

- → el elemento cambia solo el nombre. Una vez puesto, la etiqueta no tiene
  pareja, así que se le añade el cierre: queda `<c-button></c-button>`
  (aprovechando el `>` que ya había, sin duplicarlo).

**El autocompletado nunca mete nada dentro**: no se puede saber qué lleva cada
componente, así que no se adivina. Solo apertura y cierre, vacío.

> **Previsto:** un aviso «componente Cotton sin cerrar» (warning, NO error). En
> el hover del aviso sale el **quick fix «Cerrar `<c-button>`»**, que inserta el
> cierre **justo detrás** de la apertura, sin meter nada dentro:
>
> ```html
> <c-button></c-button>
> ```

**D3. Apertura sin cerrar al final del documento**

```html
<c-card>texto
```

Es el mismo caso que D2, sin nada alrededor:

- **Emparejado**: `<c-card>` no tiene pareja (`findPartner` → `undefined`).
- **Auto-rename**: si editas el nombre, no hay cierre que sincronizar → no toca
  nada más.
- **Autocompletado**: si editas el nombre y aceptas un componente, la etiqueta
  sigue sin pareja, así que recibe su cierre, vacío:

  ```html
  <c-panel></c-panel>texto
  ```

  El `texto` se queda fuera: no se adivina qué va dentro.

> **Previsto:** el aviso «componente Cotton sin cerrar» de D2, cuyo quick fix
> deja `<c-card></c-card>texto`.

**D4. Cierre huérfano**

```html
texto</c-card>
```

Es el caso inverso de D2/D3:

- **Emparejado**: `</c-card>` no tiene pareja (`findPartner` → `undefined`).
- **Auto-rename**: si editas el nombre del cierre, no hay apertura que
  sincronizar → no toca nada más.
- Las ramas de Django son fronteras: si la apertura está en otra rama, también
  es huérfano (F3, F4).

> **Previsto:** un aviso «cierre Cotton huérfano» (warning, NO error), con un
> quick fix que inserta la apertura **justo pegada delante** del cierre, sin
> meter nada dentro:
>
> ```html
> texto<c-card></c-card>
> ```
>
> El `texto` se queda fuera. Es el diagnóstico de D2 visto desde el otro lado:
> «etiqueta Cotton huérfana».

**D5. Nombre vacío o inválido**

```html
<c->  <c-...>  <c-.a>
```

- → no son etiquetas Cotton → no cuentan para el emparejado. Una etiqueta dentro
  del valor de una cabecera así sigue siendo texto.
- → `findCottonTags` sí informa de una apertura con nombre inválido (`<c-...>`),
  para que los diagnósticos digan que está mal formada y no que «no existe».

## E. Etiquetas mal anidadas

**E1. Cruzadas**

```html
<c-a><c-b></c-a></c-b>
```

- **Emparejado**: las cuatro sin pareja (no hay anidado claro).
- **Nunca son huérfanas**: cada etiqueta tiene su pareja de nombre. El quick fix
  de huérfana lo empeoraría en cadena:

  ```html
  <c-a><c-b></c-b></c-a></c-b>     ← el último </c-b> pasa a estar huérfano
  ```

> **Previsto:** un aviso «`<c-b>` se cruza con `<c-a>`» (warning), de la misma
> familia que las huérfanas (D2, D4): **etiquetas mal emparejadas**. **Sin quick
> fix**: no se sabe qué querías, `<c-a><c-b></c-b></c-a>` o
> `<c-a></c-a><c-b></c-b>`. Ambiguo → no se toca.
>
> | Variante | Mensaje | Quick fix |
> |---|---|---|
> | Huérfana (D2, D4) | «`<c-card>` sin cerrar» / «`</c-card>` sin apertura» | Sí: insertar la pareja vacía |
> | Cruzada (E1) | «`<c-b>` se cruza con `<c-a>`» | No: la intención es ambigua |

**E2. Una apertura huérfana en medio**

```html
<c-card><c-row></c-card>
```

- → `<c-row>` es **huérfana** (no tiene ningún cierre).
- → `<c-card>` ↔ `</c-card>`: **pareja limpia**, el rename funciona con
  normalidad.

**Huérfana frente a cruzada**: `<c-row>` no tiene cierre en ningún sitio → se
salta. En E1, `<c-b>` sí tiene cierre, pero fuera de `</c-a>` → eso es cruzar,
y sí rompe la pareja.

**E3. Un cierre huérfano en medio**

```html
<c-card></c-row></c-card>
```

- → `</c-row>` es **huérfano** (no tiene ninguna apertura).
- → `<c-card>` ↔ `</c-card>`: pareja limpia.

**E4. Una huérfana junto a otras parejas**

```html
<c-layout>
  <c-card>…</c-card>
  <c-row>        ← sin cerrar
</c-layout>
```

- → `<c-card>` ↔ `</c-card>` y `<c-layout>` ↔ `</c-layout>`: las dos limpias.
- → `<c-row>` es huérfana.

## F. Bloques de Django

**F1. Bloque completo dentro de la pareja**

Con una autocerrada dentro:

```html
<c-card>{% if x %}<c-icon />{% endif %}</c-card>
```

- → `<c-card>` ↔ `</c-card>`. `<c-icon … />` no tiene pareja (es autocerrada).

Con una pareja normal dentro:

```html
<c-card>{% if x %}<c-badge>Nuevo</c-badge>{% endif %}</c-card>
```

- → `<c-card>` ↔ `</c-card>` y `<c-badge>` ↔ `</c-badge>`, las dos limpias.

**F2. Una pareja completa en cada rama**

```html
{% if a %}<c-x>1</c-x>{% else %}<c-x>2</c-x>{% endif %}
```

- → `<c-x>` del `if` ↔ `</c-x>` del `if`.
- → `<c-x>` del `else` ↔ `</c-x>` del `else`.
  Nunca se cruzan entre ramas (las ramas son fronteras). `{% elif %}` también es
  frontera.

**F3. Dos aperturas en dos ramas y un solo cierre**

```html
{% if a %}<c-x>{% else %}<c-x size="lg">{% endif %}
  contenido
</c-x>
```

- → Las ramas son fronteras: ninguna `<c-x>` tiene cierre en su rama, y `</c-x>`
  no tiene apertura en la suya → **las tres son huérfanas**.

**La forma correcta**: una sola etiqueta, con el `if` envolviendo la prop:

```html
<c-x {% if not a %}size="lg"{% endif %}>
  contenido
</c-x>
```

- → `<c-x>` ↔ `</c-x>`, pareja limpia (el `{% if %}` dentro de la etiqueta no abre
  ninguna rama, B3).

> **Previsto:** los avisos de huérfana (D2, D4) para las tres, **sin quick
> fix**: añadir parejas vacías aquí no arregla nada. El aviso empuja hacia la
> forma correcta.

**F3b. El mismo prop en ramas distintas de un `if`**

Al usar la forma correcta de F3, es normal poner el mismo prop en cada rama:

```html
<c-x {% if a %}size="md"{% else %}size="lg"{% endif %}>contenido</c-x>
```

Emparejado: `<c-x>` ↔ `</c-x>`.

> **Previsto:** un prop está duplicado solo si aparece dos veces en **algún
> camino de ejecución posible**.
>
> | Caso | ¿Duplicado? |
> |---|---|
> | `{% if a %}size="md"{% else %}size="lg"{% endif %}` | **No**: las ramas se excluyen |
> | `{% if a %}size="md"{% elif b %}size="lg"{% endif %}` | **No**: igual |
> | `size="md" {% if a %}size="lg"{% endif %}` | **Sí**: si `a`, salen los dos |
> | `{% if a %}size="md" size="lg"{% endif %}` | **Sí**: los dos en la misma rama |
>
> Hoy `scanTagAttributes` se salta los `{% %}` pero lee los atributos de todas
> las ramas, así que el primer caso da **`Duplicate prop 'size'`** como
> **error** (`duplicate-usage-prop`). El escáner tendrá que decir en qué rama
> está cada atributo.

**F4. Apertura dentro del `if` y cierre después del `endif`**

```html
{% if a %}<c-x>{% endif %}…</c-x>
```

- → `<c-x>` no tiene cierre en su rama → **apertura huérfana** (D2).
- → `</c-x>` no tiene apertura en la suya → **cierre huérfano** (D4).

> **Previsto:** los avisos de huérfana, **sin quick fix**, como en F3: la pareja
> está partida por el `if`, y meter parejas vacías no arregla la intención.

**F5. Bloque con algo descuadrado dentro de la pareja**

```html
<c-card>{% if a %}<c-row>{% endif %}</c-card>
```

- → `<c-row>` no tiene cierre en su rama → **apertura huérfana** (D2).
- → `<c-card>` ↔ `</c-card>`: pareja limpia, la huérfana no la rompe (E2).

> **Previsto:** el aviso de D2 sobre `<c-row>`, con su quick fix
> (`<c-row></c-row>` dentro del `if`).

**F6. `{% for %}` con `{% empty %}`**

```html
{% for i in items %}<c-item>…</c-item>{% empty %}<c-empty />{% endfor %}
```

- → `<c-item>` ↔ `</c-item>`, dentro del `for`.
- → `<c-empty />` es **autocerrada**, dentro del `empty`: sin pareja, y no es
  huérfana. `{% empty %}` es frontera.

**F7. `{% with %}`, `{% block %}` y otros bloques que se cierran con `end…`**

- → se tratan igual que `if`: un segmento con su propio nivel. Los bloques
  anidados anidan sus segmentos: una pareja solo vale dentro de uno.

**F8. Etiquetas propias de librerías** (`{% cache %}…{% endcache %}`,
`{% blocktrans %}`…)

- → **cualquier** `{% nombre %}` que tenga su `{% endnombre %}` es un bloque. Si
  no aparece el `end…`, es una etiqueta simple (`{% url %}`, `{% csrf_token %}`) y
  no abre nada.

**F9. Pareja partida entre plantillas (`{% include %}` / `{% extends %}`)**

Con `{% include %}`, la apertura en un fichero y el cierre en otro:

```html
<!-- page.html -->
{% include "header.html" %}
contenido
{% include "footer.html" %}

<!-- header.html -->
<c-layout title="Inicio">

<!-- footer.html -->
</c-layout>
```

- → `<c-layout>` en `header.html`: **apertura huérfana** (D2).
- → `</c-layout>` en `footer.html`: **cierre huérfano** (D4).

Con `{% extends %}`, la apertura y el cierre en bloques distintos:

```html
<!-- page.html -->
{% extends "base.html" %}
{% block header %}<c-layout title="Inicio">{% endblock %}
{% block footer %}</c-layout>{% endblock %}
```

- → Cada `{% block %}` es una rama distinta (F7) → `<c-layout>` y `</c-layout>`
  son **huérfanos**.

Cotton compila cada plantilla por separado, y Django renderiza cada `include` y
cada `block` como una pieza independiente: una pareja no puede estar partida
así.

> **Previsto:** los avisos de huérfana, **sin quick fix**: la solución es mover
> la pareja entera a un sitio, y eso no se puede adivinar.

## G. Etiquetas especiales de Cotton

**G1. `<c-slot>`**

```html
<c-card><c-slot name="footer">…</c-slot></c-card>
```

- → `<c-card>` ↔ `</c-card>` y `<c-slot>` ↔ `</c-slot>`: se emparejan como
  cualquier otra.

**G2. `<c-component is="…">`**

```html
<c-component is="atoms.button">…</c-component>
```

- → `<c-component>` ↔ `</c-component>`, por el nombre `component`, no por el `is`.

**G3. `<c-vars>` sin barra**

```html
<c-card>
  <c-vars title="x">
  …
</c-card>
```

En la documentación de Cotton, `c-vars` va autocerrada (`<c-vars … />`). Si
alguien la escribe sin `/`, contaría como apertura sin cierre y haría ambigua la
pareja de `<c-card>`. Por eso `<c-vars>` es **siempre autocerrada**, se escriba
como se escriba.

- → `<c-card>` ↔ `</c-card>`.

## H. Qué hace cada funcionalidad con el resultado

### Auto-rename de etiquetas

Notación: **antes** es el texto antes de la edición; **escribo** es lo que hace
el usuario; **después** es cómo queda el documento.

**H1. Cambio el nombre de la apertura → el cierre se actualiza**

```html
antes:    <c-card>Hola</c-card>
escribo:  cambio «card» por «panel» en la apertura
después:  <c-panel>Hola</c-panel>
```

- → Se sincroniza letra a letra, escribiendo y borrando: `<c-cardx>`…`</c-cardx>`,
  etc.

**H2. Cambio el nombre del cierre → la apertura se actualiza**

```html
antes:    <c-card>Hola</c-card>
escribo:  cambio «card» por «panel» en el cierre
después:  <c-panel>Hola</c-panel>
```

**H2b. Renombrar con pareja clara: solo cambian los dos nombres**

```html
<c-button variant="primary">Guardar <c-icon name="ok" /></c-button>
```

- → Al renombrar `button` → `link`, se editan **solo** la apertura y el cierre.
  Lo de dentro (atributos, contenido, componentes anidados) **no se toca**, y una
  anidada con el mismo nombre conserva su propia pareja:

```html
<c-link variant="primary">Guardar <c-icon name="ok" /></c-link>
```

**H2c. Renombrar y terminar con el autocompletado**

```html
<c-butto|>Guardar</c-butto>     ← el auto-rename ya ha ido sincronizando el cierre
```

- → Al aceptar `c-button`, el autocompletado cambia el nombre de la apertura; el
  auto-rename cambia después el del cierre, como con cualquier otro cambio de
  nombre. La etiqueta tiene pareja, así que no se añade ningún cierre:

```html
<c-button>Guardar</c-button>
```

Funciona porque el auto-rename mantiene la pareja sincronizada con cada letra:
en ningún momento deja de ser clara, y mientras el nombre pasa por estados que
no son nombres válidos, la pareja se recuerda (I1).

**H3. Escribo una etiqueta nueva dentro de otra → no se toca nada** (D1, D2)

```html
antes:    <c-card>
          </c-card>
escribo:  <c-button> dentro, a mano
después:  <c-card>
            <c-button>
          </c-card>          ← </c-card> intacto
```

**H4. Renombro una etiqueta sin pareja clara → no toca ninguna otra**

Huérfana (D2, D4, F3, F4):

```html
antes:    <c-card><c-row></c-card>
escribo:  cambio «row» por «col»
después:  <c-card><c-col></c-card>      ← </c-card> intacto
```

Cruzada (E1):

```html
antes:    <c-a><c-b></c-a></c-b>
escribo:  cambio «b» por «x» en la apertura
después:  <c-a><c-x></c-a></c-b>        ← </c-b> intacto
```

**H5. Pegar encima del nombre también es renombrar**

```html
antes:    <c-card>Hola</c-card>
escribo:  selecciono «card» de la apertura y pego «panel»
después:  <c-panel>Hola</c-panel>
```

- → Da igual cómo cambie el nombre (tecleado o pegado): si la pareja era
**clara**, se renombra. Si no lo era, no se toca nada (H4).

Lo que **no** es renombrar:

- **Pegar un bloque entero** que trae sus propias etiquetas: no se edita el
  nombre de ninguna etiqueta existente → no se toca nada.
- **Deshacer / rehacer** (`Ctrl+Z` / `Ctrl+Y`): no disparan el auto-rename. El
  deshacer ya devuelve las dos ediciones juntas (H6); si lo disparasen,
  pelearían con la pila de deshacer.

**H6. Un solo `Ctrl+Z` deshace las dos ediciones**

```html
antes:    <c-card>Hola</c-card>
escribo:  «card» → «panel» (el cierre se sincroniza solo)
después:  <c-panel>Hola</c-panel>
Ctrl+Z:   <c-card>Hola</c-card>         ← apertura y cierre a la vez
```

**H7. Borro el prefijo `c-`**

```html
antes:    <c-card>Hola</c-card>
escribo:  cambio «c-card» por «div» en la apertura
después:  <div>Hola</c-card>            ← el cierre no cambia
```

- → **No se sincroniza**. `<div>` ya no es Cotton y no es asunto de esta
  extensión. Queda un `</c-card>` huérfano (D4). Escribir en los atributos
  tampoco sincroniza. Una reescritura que conserva el prefijo `c-`
  (`c-atoms.badge` → `c-atoms.icon`) sigue siendo un cambio de nombre.

**H8. Multicursor**

```html
antes:    <c-card>1</c-card>
          <c-card>2</c-card>
escribo:  un cursor en cada apertura, cambio «card» por «panel» en las dos
después:  <c-panel>1</c-panel>
          <c-panel>2</c-panel>
```

- → Cada cursor se trata por separado, con la misma regla.

**H9. El auto-rename guarda el estado anterior; no es linked editing**

H2c depende de que el auto-rename sincronice letra a letra **sin configurar
nada**. Con linked editing solo funcionaría si el usuario activa
`editor.linkedEditing`. Por eso el auto-rename guarda una copia de cada
documento y planifica cada cambio contra el texto de **antes**: si la pareja era
clara es un hecho del documento antes de la pulsación, que puede ser
justamente lo que la ha roto.

- → Los nombres que ya no coincidían antes de la edición siguen siendo
  independientes: en `<c-a>x</c-b>`, renombrar `a` no reescribe `</c-b>`.
- → Una pareja partida por una rama de Django no es una pareja, se llamen como se
  llamen.

### Convertir entre `<c-NOMBRE>` y `<c-component is="NOMBRE">`

Hoy la bombilla ofrece la conversión como refactorización
(`src/core/providers/refactor.ts`). Busca el cierre con su propio emparejador
(`findClosingTag`), que no tiene en cuenta las comillas, y la ofrece tenga la
etiqueta pareja clara o no.

> **Previsto:** todo lo de H10–H12, y migrar `refactor.ts` a `findPartner`.
>
> **Botón en el hover** de la etiqueta. Un `CodeAction` solo tiene título y vive
> en la bombilla, así que el botón va en el hover que ya enseña los props, con
> una línea de ayuda debajo. La bombilla sigue ofreciéndolo también.
>
> - **Mensaje dinámico**: lleva el nombre real del componente, para
>   **cualquier** componente, en las dos direcciones.
> - **Condición para que salga el botón**: el componente tiene que **existir** y
>   estar **bien cerrado** (pareja clara, o autocerrada). Si no existe (I19), si
>   es huérfano o si está cruzado (H11), no hay botón.
> - Solo cambian la apertura y el cierre; atributos y contenido se mantienen.

**H10. Forma directa → dinámica** (previsto)

```html
<c-atoms.badge variant="info">Nuevo</c-atoms.badge>
```

Hover:

```text
[Convertir a <c-component is="atoms.badge">]
Cambia <c-atoms.badge> por su forma dinámica. Solo cambian la apertura y el
cierre; los atributos y el contenido se mantienen.
```

```html
después:  <c-component is="atoms.badge" variant="info">Nuevo</c-component>
```

**H10b. Forma dinámica → directa** (previsto)

```html
<c-component is="forms.input" name="email" />
```

Hover:

```text
[Convertir a <c-forms.input>]
Cambia <c-component is="forms.input"> por su forma directa. ...
```

```html
después:  <c-forms.input name="email" />
```

**H10c. `is` sin un nombre fijo → sin botón** (previsto)

```html
<c-component :is="tipo">…</c-component>
<c-component is="{{ tipo }}">…</c-component>
```

- → No se sabe a qué componente convertir → **no sale el botón**.

**H11. Sin pareja clara → sin botón** (previsto)

```html
<c-card><c-button></c-card>
```

- → `<c-button>` es huérfana: **no sale** el botón ni en el hover ni en la
  bombilla. Hoy la bombilla sí lo ofrece, y su emparejador podría reescribir el
  cierre equivocado.

**H12. Autocerrada → sí sale, solo cambia la apertura** (previsto)

```html
antes:    <c-icon name="ok" />
hover:    [Convertir a <c-component is="icon">]
después:  <c-component is="icon" name="ok" />
```

### Autocompletado de etiquetas

Sobre una apertura que ya existe (con su `>` escrito), el elemento del
autocompletado cambia **solo el nombre**. Lo que pasa después se decide
**después** de aplicarlo, sobre el documento tal y como queda: el auto-rename
renombra la pareja, como con cualquier otro cambio de nombre, y
`closeCompletedTag` añade un cierre vacío solo si la etiqueta sigue sin pareja
(ni una clara ni una que el auto-rename esté siguiendo). Decidirlo antes sería
decidirlo demasiado pronto: la lista se pide cuando el nombre puede estar a
medio borrar (`<c-atoms.` no es un nombre válido), el auto-rename puede estar
todavía sincronizando el cierre, y VS Code sigue filtrando la misma lista
mientras escribes.

Sin `>`, la etiqueta se está escribiendo de cero, y el elemento escribe la
pareja vacía entera de una vez (D1).

**H13. Pareja clara → cambian los dos nombres y nada más** (H2b, H2c)

El elemento renombra la apertura, el auto-rename renombra el cierre, y no se
añade ningún cierre.

**H14. Sin pareja clara → se añade un cierre vacío** (D2)

```html
antes:    <c-card>
            <c-butto|>
          </c-card>
acepto:   c-button
después:  <c-card>
            <c-button></c-button>
          </c-card>          ← </c-card> intacto
```

- → Lo mismo con etiquetas cruzadas (E1) y con las etiquetas integradas.

## I. Casos límite

### Renombrado

**I1. Borro el nombre entero y escribo otro**

```html
antes:    <c-card>…</c-card>
escribo:  borro «card» hasta dejar <c-> y escribo «panel»
después:  <c-panel>…</c-panel>
```

`<c->` no es una etiqueta (D5): en ese momento ningún escaneo ve la pareja. Por
eso el auto-rename **recuerda la última pareja clara** mientras se sigue
editando el nombre de esa misma etiqueta, y el cierre no se vacía por el camino.
Es una forma muy normal de renombrar; no puede romperse.

- → La memoria también sigue una edición hecha en el cierre, y sigue siendo válida
  mientras la sincronización de la pulsación anterior no ha llegado (un Retroceso
  mantenido).
- → Un cambio en cualquier otro sitio, un espacio que termina el nombre o un
  deshacer olvidan la pareja recordada.

**I2. Multicursor con los dos cursores en la misma pareja**

```html
escribo:  un cursor en <c-card> y otro en </c-card>, cambio «card» por «panel»
después:  <c-panel>…</c-panel>
```

- → Los nombres ya coinciden tras la edición → **no se sincroniza nada** (no se
  aplica el cambio dos veces).

### Emparejado

**I3. Mismo nombre anidado con un cierre de menos o de más**

Son **dos ejemplos distintos**. Los números marcan cada etiqueta.

Ejemplo 1: **dos aperturas y un cierre** (falta un cierre):

```html
<c-a>①  <c-a>②  </c-a>③
```

- → ② ↔ ③: el cierre va con la apertura **más cercana**.
- → ① es **huérfana**.

Ejemplo 2: **una apertura y dos cierres** (sobra un cierre):

```html
<c-a>①  </c-a>②  </c-a>③
```

- → ① ↔ ②: la apertura se queda con el **primer** cierre.
- → ③ es **huérfano**.

Igual que VS Code y los navegadores (ver *Alineación con HTML*).

**I4. Mayúsculas en el nombre**

```html
<c-Card>…</c-Card>
<c-Card>…</c-card>
```

Cotton no prohíbe las mayúsculas: convierte el nombre en una ruta, y `<c-Card>`
busca `cotton/Card.html`. Los ficheros van en minúscula (`card.html`), y en
Linux `Card.html` ≠ `card.html` → **no existe**.

- → El error `component 'Card' not found` (`COMPONENT_NOT_FOUND`) ya sale, porque
  `findComponentFile` compara el nombre exacto.
- → **Emparejado**: es una etiqueta Cotton y el nombre se compara **exacto**.
  Primera línea: `<c-Card>` ↔ `</c-Card>`. Segunda: nombres distintos → las dos
  huérfanas.

**I5. `</c-vars>` suelto**

G3 dice que `<c-vars>` es siempre autocerrada, así que un `</c-vars>` es un
cierre que nunca tiene pareja: un **cierre huérfano**.

> **Previsto:** el aviso de D4, para que se vea y se quite.

**I6. `c-vars` con mayúsculas**

```html
<c-VARS title="x" />
<C-vars title="x" />
<C-VARS title="x" />
```

- → Para el emparejado **es Cotton**: un `c-vars` mal escrito. `vars` es una
  palabra reservada, así que no hay ambigüedad posible. Las tres son
  autocerradas, como cualquier `<c-vars>` (G3). La excepción es solo para una
  apertura `vars`: `<C-Card>` sigue siendo HTML (A9), y `<c-Card>` conserva su
  nombre (I4).
- → Para los usos, `findCottonTags` solo cuenta un `c-` en minúscula, con el
  nombre tal cual: `<c-VARS>` sale como una etiqueta llamada `VARS`, y `<C-vars>`
  no es un uso.

> **Previsto:** diagnóstico «`<c-vars>` va en minúsculas» + **quick fix** que lo
> deja en `<c-vars title="x" />`.

**I7. `<c-slot>` y `<c-vars>` dentro de una anotación**

`<c-slot>` como contenido de una anotación:

```html
{# @trigger <c-card><c-slot name="footer">Ok</c-slot></c-card> #}
```

- → `<c-card>` ↔ `</c-card>` y `<c-slot>` ↔ `</c-slot>`, dentro del ámbito de la
  anotación (C5).

`<c-vars>` dentro de una anotación:

```html
{# @trigger <c-vars title="x" /> #}
{# @trigger <c-vars title="x"> #}
```

- → Las dos son **autocerradas** (G3): sin pareja, y no son huérfanas.

Son etiquetas normales dentro del ámbito de la anotación.

**I8. Dos anotaciones en la misma línea**

```html
{# @slot <c-a> #} {# @trigger </c-a> #}
```

- → **Emparejado**: cada anotación es su propio ámbito → no se emparejan entre
  ellas; `<c-a>` y `</c-a>` son huérfanas.

> **Previsto:** un diagnóstico de severidad **hint** (la sugerencia discreta de
> VS Code, no un warning: es más un tema de formato que un error) + **quick
> fix** que separa cada anotación en su línea:
>
> ```html
> {# @slot <c-a> #}
> {# @trigger </c-a> #}
> ```
>
> Va con los diagnósticos de formato de las anotaciones (C5c, C5e).

**I9. `{% if %}` sin `{% endif %}`**

F8 dice que una etiqueta sin `end…` no abre nada. Sus `{% else %}` tampoco hacen
nada: sin un `if` cerrado no hay ramas. Un `if` sin cerrar no impide que uno
cerrado a su alrededor sea frontera.

**I10. `{% endif %}` o `{% else %}` sueltos**

- → **Se ignoran**. Un `end…` suelto de otro bloque tampoco cierra el bloque que
  lo rodea.

**I11. `{% IF %}` en mayúsculas y `{%- if -%}`**

- → **No son bloques**. Django distingue mayúsculas, y `{%-` no es sintaxis de
  Django. Un `{% ENDIF %}` en mayúsculas no cierra un bloque real.

**I12. `{% if %}` dentro de una zona que no se lee**

```html
<!-- {% if a %} --> <c-x> <!-- {% endif %} -->
```

Django sí ejecuta ese `if`, pero las zonas que no se leen no se leen (C).

- → **Se ignoran también los bloques** dentro de comentarios HTML, `<script>`,
  `<style>` y valores de atributo. Es raro, y así la regla es simple.

### Comentarios

**I13. `{# … #}` normal de varias líneas**

```html
{# antes era
   <c-panel> #}
```

- → **Es solo un comentario**: se ignora. `<c-panel>` no existe para la
  extensión. Sin diagnóstico.
- → El trato especial de C5e es **solo** para los `{# #}` que empiezan por una
  palabra reservada (anotaciones).
- → Diferencia con Django, aceptada: Django sí ejecuta un `{# #}` de varias
  líneas, así que ese `<c-panel>` se pintaría. Es un caso raro.

**I14. Anotación sin su `#}` en la misma línea**

```html
{# @trigger <c-a>
```

**Regla de las anotaciones rotas: primero se arregla la anotación, luego se
detectan sus componentes.**

- → Mientras esté rota, **no se detecta ningún componente** de dentro: `<c-a>` no
  existe (ni emparejado, ni diagnósticos, ni hover).
- → Si no hay ningún `#}` más adelante en el documento, el salto termina al
**final de la línea**: una anotación sin cerrar solo esconde su propia línea, a
diferencia de un `<!--` sin cerrar (C4), que en HTML sí cruza líneas. En
`<c-card>{# @trigger <c-card>\n</c-card>`, la pareja de fuera está limpia.

- → Cuando queda bien cerrada, es una anotación normal y funciona todo (C5).

> **Previsto:** **diagnóstico** + **quick fix** que la cierra en la misma
> línea:
>
> ```html
> {# @trigger <c-a> #}
> ```
>
> Va con C5c, C5e e I8.

**I15. Comentario dentro de un valor de atributo**

```html
<c-card title="{# nota #} <!-- x -->">…</c-card>
```

- → **Gana el valor de atributo**: es texto (C8) y no abre ningún comentario.
  Igual en las etiquetas HTML normales (`<div title="<!-- ">`).

### Dónde termina una etiqueta

**I16. Una apertura cortada por otra etiqueta**

```html
<c-a x="1" <p>texto</p>
```

- → Un `<` fuera de un valor **invalida** la apertura (no hay token). Mismo trato
  que B6.

**I17. HTML mal formado alrededor** (C8 obliga a leer las etiquetas HTML)

```html
<div title=a>b> texto   si a < b   <c-card>…</c-card>
```

- → Una etiqueta HTML empieza por `<` + letra; un valor sin comillas termina en
  espacio o `>` (B5). `b>` y `a < b` son texto. `<c-card>` ↔ `</c-card>`.
- → Una cabecera HTML que no termina nunca (`<div class="x <c-card>y</c-card>`)
  no se traga el documento: la pareja de detrás está limpia.

### Autocompletado y hover

**I18. Autocompletado con atributos detrás del cursor**

```html
<c-atoms.butto| size="lg">…</c-atoms.butto>
```

- → Los dos nombres son **exactos**, aunque estén mal escritos: el emparejado
  mira el texto, no si el componente existe. Así que hay pareja clara, y el
  resultado es un renombrado: `<c-atoms.button size="lg">…</c-atoms.button>`.
- → Sin pareja, se añade el cierre **conservando los atributos**:
  `<c-atoms.button size="lg"></c-atoms.button>`.

**I19. Componente que no existe**

```html
<c-no-existe>…</c-no-existe>
```

Es un **intento** de componente, y la pareja es exacta:

- → **Rename**: sí, apertura y cierre se sincronizan (como en I18).
- → **Diagnóstico**: `component 'no-existe' not found` (`COMPONENT_NOT_FOUND`),
  que ya sale.

> **Previsto:** el **botón de convertir no sale**. No tiene sentido convertir
> un componente que no existe (H10–H12).

### Comprobaciones técnicas

**I20.** Finales de línea CRLF (`</c-card\r\n>`), y la regla de «una línea» de
las anotaciones con `\r\n`.

**I21.** Tabuladores y saltos de línea en `</c-card\t>` (A8).

**I22.** Caracteres multibyte (tildes, emoji) antes de las etiquetas: los
offsets son índices de string de JS, los mismos que usa `document.offsetAt`,
así que coinciden con los del editor.

**I23. Rendimiento.** `findPartner` llamado etiqueta a etiqueta sería
cuadrático en un documento entero.

- → Todas las parejas se resuelven **en la misma pasada** del escáner, y
  `findPartner` es una consulta.
- → El auto-rename solo escanea cuando la edición puede tocar el nombre de una
  etiqueta: una mirada barata hacia atrás buscando `<c-` o `</c-` descarta
  cualquier otra pulsación, y los tokens de un escaneo se reutilizan.

**I24. Un cierre solo admite espacios en blanco**

```html
<c-card>…</c-card >          ← espacio: cierre válido
<c-card>…</c-card	>          ← tabulador: cierre válido
<c-card>…</c-card
>                            ← salto de línea: cierre válido
<c-card>…</c-card class="x"> ← caracteres reales: NO es un cierre
```

- → Entre el nombre y el `>` solo puede haber espacios, tabuladores o saltos de
  línea. Con cualquier otro carácter **no es un cierre**: en el último ejemplo,
  `<c-card>` queda huérfana.
- → Diferencia con HTML, a propósito: los navegadores lo aceptan e ignoran el
  atributo.
