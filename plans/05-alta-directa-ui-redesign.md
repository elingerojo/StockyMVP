---
document: Alta directa — brief de rediseño visual
role: contrato mínimo para rediseñar solo la interfaz del alta directa
language: es
updated: 2026-12-06
depends_on: 00-referencia.md, 02-fases.md, 05-alta-directa.md
---

# 05b — Alta directa: brief para rediseñar solo la interfaz

> Este documento no cambia producto ni contratos y **no es el plan de la
> función**. El registro de la decisión de backend (opción B) está en
> [`05-alta-directa.md`](05-alta-directa.md); aquí solo se describe lo que ya
> existe para que un rediseño visual no reconstruya reglas de negocio. Si algo
> contradice `00-referencia.md`, gana `00`.

## 1. Frontera del cambio

- **Dentro:** plantillas y estilos de la PWA Angular: pantalla de inicio y
  pantalla de alta directa, más el toast de confirmación.
- **Fuera:** `backend/`, `shared/` y la capa de transporte
  [`api.ts`](../frontend/src/app/api.ts). Ese archivo expone dos métodos con
  nombre de intención y el rediseño **no los toca**.
- Sin cambios de rutas, de esquema ni de la función de completitud.

## 2. Lo que ya existe (no reimplementar)

| Pieza | Ubicación | Qué hace |
|---|---|---|
| Entrada desde inicio | [`app.component.ts`](../frontend/src/app/app.component.ts) | Botón `data-testid="alta-directa"` abre la alta con `altaModo = "directa"` |
| Pantalla de alta | [`alta.component.ts`](../frontend/src/app/alta.component.ts) | `modo = "directa"` cambia la pantalla a una sola columna |
| Alta activa | `StockyApi.crearAlta()` → `POST /api/v1/productos` | Promueve si no falta nada |
| Puerta de borradores | `StockyApi.crearAltaBorrador()` → `POST /api/v1/productos/borrador` | Nunca promueve; acepta cualquier dato |
| Categorías | `StockyApi.categorias()` → `GET /api/v1/categorias` | Alimenta el campo libre; el servidor crea la que no exista |
| Toast | `app.component.ts` | `rol="status"`, cinco segundos, distingue activa de borrador |

## 3. Reglas que la UI debe conservar

1. **Dos botones independientes, nunca excluyentes** (salvo formulario vacío):
   - `Guardar en borradores`: habilitado con **cualquier** campo o una foto.
   - `Dar de alta (activa)`: habilitado solo con **dos fotos, código, precio y
     color `#RRGGBB`**. La categoría no se exige porque el servidor cae en
     `por-definir`; `unidad` y `color_lab` los resuelve el servidor.
2. **Todas las claves son opcionales.** Lo que falte deja la pieza en
   `BORRADOR`, y la respuesta trae `faltantes` para mostrar.
3. **Ciclo:** tras un `201`, el formulario y las miniaturas se limpian en el
   mismo lugar; no hay pantalla de resultado en modo directo.
4. **Salida explícita:** `Salir a inicio` siempre visible en la cabecera.
5. **Fotos:** dos casilleros fijos de `MIN_FOTOS_SKU` (2). Vacío = zona punteada
   que abre la cámara; ocupado = miniatura local con acción de quitar. Cámara y
   galería se ofrecen siempre en modo directo.
6. **Autoguardado:** el payload lleva `origen`; un borrador de captura y uno
   directo nunca se mezclan. No cambiar esa marca.
7. **Accesibilidad y pruebas:** mantener los `data-testid` actuales
   (`identificar`, `alta-directa`, `directa-foto-camara`,
   `directa-foto-galeria`) y el toast con `role="status"`. El e2e
   [`alta-directa.spec.ts`](../e2e/alta-directa.spec.ts) debe seguir verde sin
   cambios de selectores.

## 4. Estados y textos que la UI ya produce

| Estado | Texto del toast |
|---|---|
| `ACTIVO` | `Guardado en Neon · alta activa` + «nombre» activa con stock 0 |
| `BORRADOR` con faltantes | `Guardado en Neon · borrador` + faltan: lista traducida |
| `BORRADOR` sin faltantes | `Guardado en Neon · borrador` + completa y lista para promover |

Claves de `faltantes` y su etiqueta: `fotos`, `codigo` → código, `precio`,
`color_hex` → color, `color_lab` → color medido, `unidad`, `categoria`.

## 5. Estados de error que ya se manejan

- `422 IMAGEN_INVALIDA`: la foto no pasó el control de calidad.
- `503 VISION_NO_DISPONIBLE`: el servicio de visión no respondió; la foto se
  analiza al guardar, así que el error aparece en el envío.
- Resto: el sobre `code` + `request_id` se traduce en
  [`mensajeDeError()`](../frontend/src/app/api.ts).

## 6. Criterios de aceptación del rediseño

1. `npm run verify:fast` en verde.
2. `npx playwright test` en verde, sin editar [`alta-directa.spec.ts`](../e2e/alta-directa.spec.ts).
3. Un formulario vacío deja ambos botones deshabilitados; con un solo campo,
   solo el de borradores queda activo; con dos fotos, código, precio y color,
   ambos quedan activos.
4. Tras guardar, el formulario está vacío y la pantalla sigue en la alta.
5. `Salir a inicio` vuelve al inicio con el botón de captura visible.

## 7. Fuera de alcance

- Cambiar reglas de completitud o promover automáticamente sin foto.
- Alta offline, selección de unidad y edición de variantes.
- Rediseño de la Bandeja, la cola, la ficha o el panel de administración.
