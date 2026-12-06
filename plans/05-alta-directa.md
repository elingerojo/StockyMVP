---
document: Alta directa — plan de registro (opción B)
role: decide y documenta el alta sin identificación ya implementada
language: es
updated: 2026-12-06
depends_on: 00-referencia.md, 02-fases.md
---

# 05 — Alta directa: plan de registro

> Documento de registro, no de trabajo pendiente. Describe lo que **ya existe**
> en el código y por qué se eligió así. No cambia contratos: la matriz de
> `00-referencia.md` §3 sigue siendo la fuente de la superficie. El rediseño
> visual vive aparte, en [`05-alta-directa-ui-redesign.md`](05-alta-directa-ui-redesign.md).

## 1. El problema

El flujo original obliga a identificar antes de dar de alta: la app toma una
foto, llama a `POST /capturas` y solo desde la pantalla de resultado aparece la
opción de alta. Para carga inicial de inventario eso gasta una inferencia por
pieza y no permite dar de alta un artículo que todavía no tiene foto.

La función añade una segunda entrada que escribe catálogo sin pasar por visión,
sin candidatos y sin motor de decisión.

## 2. Decisión: puerta por ruta, no bandera en el cuerpo

Se evaluaron tres formas de expresar la intención (alta activa contra borrador):

| Forma | Veredicto | Motivo |
|---|---|---|
| Bandera `guardar_como_borrador` en el cuerpo | Descartada | Un booleano opcional olvidado produce un `ACTIVO` silencioso |
| Subruta de borradores (elegida) | Adoptada | La URL dice la intención y el servidor la hace estructural |
| `/productos` estricto que rechaza incompletos | Descartada | Rompe F4: guardar incompleto es un resultado válido, no un error |

Consecuencia: `POST /productos` conserva la promoción automática y
[`POST /productos/borrador`](../backend/src/routes/productos.ts:124) fija
`promoverSiCompleto: false`, de modo que una pieza completa también puede
quedarse en borradores para revisarla antes de publicar.

## 3. Contrato

| Ruta | Acceso | Validación | Resultado |
|---|---|---|---|
| `POST /api/v1/productos` | sesión de dispositivo | misma que F4, `faltantes` informado | `201 ACTIVO` si no falta nada; `201 BORRADOR` si falta algo |
| `POST /api/v1/productos/borrador` | sesión de dispositivo | mismo cuerpo y mismas validaciones | `201 BORRADOR` siempre, incluso con `faltantes` vacío |

- Mismo esquema de entrada: [`productoCreateSchema`](../shared/src/schemas.ts:56). No hay campos nuevos.
- Cuerpo compartido por una sola función interna `crearAlta`, que resuelve
  categoría, unidad y ubicaciones, prepara los análisis de fotos y llama al
  repositorio. Evita duplicar el camino entre las dos rutas.
- La ruta nueva se declara en [`SURFACE_RULES`](../backend/src/auth/surface.ts:100)
  con acceso `session`, junto a las demás subrutas de acción.
- El lote de efectos no cambia: [`alta_rapida`](../backend/src/lotes/processor.ts:245)
  ya fija `promoverSiCompleto: false`.

## 4. Superficie de cliente

En [`api.ts`](../frontend/src/app/api.ts:506) la intención queda en el nombre del
método, no en un parámetro:

| Método | Destino |
|---|---|
| `crearAlta()` | `POST /productos` o `/productos/:id/skus` con `productoId` |
| `crearAltaBorrador()` | `POST /productos/borrador`; una variante cae en `crearAlta()` |
| `categorias()` | `GET /categorias`, para el campo libre de categoría |

Ambos comparten `cuerpoDeAlta`, así que el componente nunca arma la petición a mano.

## 5. Reglas de la pantalla

- `modo = "directa"` es una sola pantalla; no hay paso 1 de 2 ni lista de candidatos.
- Todas las claves son opcionales. Lo que falte queda en `BORRADOR` y se muestra en `faltantes`.
- Dos casilleros de foto fijos, `MIN_FOTOS_SKU = 2`, con cámara y galería siempre
  ofrecidas en modo directo.
- Dos botones independientes y nunca excluyentes salvo formulario vacío:
  - `Guardar en borradores`: cualquier campo o una foto.
  - `Dar de alta (activa)`: dos fotos, `codigo`, `precio` y `color_hex`. La
    categoría no se exige porque el servidor cae en `por-definir`; `unidad` y
    `color_lab` los resuelve el servidor.
- Tras un `201` la pantalla se limpia en el lugar y sigue en el ciclo.
- `Salir a inicio` siempre visible.
- El payload de autoguardado lleva `origen` (`directa` o `captura`) y la lectura
  se filtra por él: un borrador de captura nunca prellena un alta directa.
- El toast distingue `activa` de `borrador` y traduce las claves de `faltantes`
  desde un solo mapa, [`etiquetaDeFaltante()`](../frontend/src/app/alta.component.ts:845).

## 6. Mapa de archivos

| Archivo | Cambio |
|---|---|
| [`routes/productos.ts`](../backend/src/routes/productos.ts:68) | Helper compartido y ruta `/productos/borrador` |
| [`auth/surface.ts`](../backend/src/auth/surface.ts:100) | Regla `session` de la ruta nueva |
| [`shared/src/types.ts`](../shared/src/types.ts:496) | `CategoriaApi` y `CategoriasResponse` |
| [`frontend/src/app/api.ts`](../frontend/src/app/api.ts:506) | `crearAlta`, `crearAltaBorrador`, `categorias` |
| [`frontend/src/app/alta.component.ts`](../frontend/src/app/alta.component.ts:269) | Modo directo, casilleros, categoría, dos botones, ciclo, origen |
| [`frontend/src/app/app.component.ts`](../frontend/src/app/app.component.ts:372) | Entrada desde inicio, `altaModo`, toast, salida |
| [`backend/src/__tests__/alta.test.ts`](../backend/src/__tests__/alta.test.ts:273) | Alta sin foto y contraste entre puertas |
| [`backend/src/__tests__/surface.test.ts`](../backend/src/__tests__/surface.test.ts:55) | Matriz de la ruta nueva |
| [`e2e/alta-directa.spec.ts`](../e2e/alta-directa.spec.ts:135) | Ciclo, gates y salida a inicio |

## 7. Aceptación

1. `POST /productos/borrador` sin fotos responde `201 BORRADOR` con `faltantes`
   y **no** llama al cliente de visión.
2. El mismo cuerpo completo por la puerta de borradores responde `BORRADOR` con
   `faltantes` vacío; por `POST /productos` responde `ACTIVO`.
3. Un borrador completo se publica después con `POST /skus/:id/promover`.
4. La superficie declara la ruta nueva y sigue fallando cerrada para una ruta no
   declarada.
5. Un formulario vacío deja ambos botones deshabilitados; con un campo, solo el
   de borradores; con dos fotos, código, precio y color, ambos.
6. Tras guardar, el formulario y los casilleros quedan vacíos y la pantalla sigue
   en el alta; `Salir a inicio` vuelve al inicio.
7. `verify:fast` en verde y `npx playwright test` en verde sin editar los
   selectores de [`alta-directa.spec.ts`](../e2e/alta-directa.spec.ts).

## 8. Fuera de alcance

- Relajar la completitud para que una pieza sin foto llegue a `ACTIVO`: el
  `CHECK` de la base rechaza un `ACTIVO` sin `color_lab`.
- Alta directa offline, selección de unidad y alta directa de variantes.
- Rediseño visual: tratado en el brief aparte.
