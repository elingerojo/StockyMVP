# Estado de implementación por fase

Documento de traspaso para las siguientes tareas de implementación. No sustituye
a [`plans/00-referencia.md`](../plans/00-referencia.md),
[`plans/01-esquema-ddl.md`](../plans/01-esquema-ddl.md),
[`plans/02-fases.md`](../plans/02-fases.md) ni
[`plans/03-operacion.md`](../plans/03-operacion.md): solo registra **qué ya
existe en el repositorio** para no deducirlo de nuevo.

Última actualización: **2026-12-06**.

## Resumen

| Fase | Estado | Evidencia principal |
|---|---|---|
| **F0** | Completa | Monorepo `shared`/`backend`/`frontend`, `vision/` Python aparte, scripts raíz, `GET /health`, PWA shell, aprovisionamiento `dev` y `verify:connectivity` |
| **F1** | **Completa y verificada** | Línea base aplicada dos veces en Neon `dev`; `verify:full` en verde el 2026-12-05; allowlist de superficie; auth completa; contrato compartido consumido por backend y frontend |
| **F2** | **Completa (local, `fake`)** | Visión `fake` determinista, motor de decisión v4, `POST /capturas`, drilldown, feedback, `GET /capturas`, `POST /fotos` y `GET /files/:token` fake; pantalla de resultado conmutada por `salida` en la PWA y tabla de presentación compartida con su test |
| **F3** | **Completa y verificada en `dev`** | Visión real `onnx` desplegada (`b560881`, Python 3.12.16), `/ready` y `/health/model-pair` en 200, captura live 201 `ALTA_MANUAL`/`cold_start` con `latencia_ms.vision=7837`, `verify:full` y `verify:connectivity` en verde |
| **F4** | **Completa (local, `fake`)** | `ObjectStorage` fake/live R2 con estanterías `tmp/` y `catalogo/`, `POST /fotos` con token opaco y EXIF eliminado, alta transaccional con `faltantes`, medoid de `skus.color_lab`, variante y promoción, catálogos operativos, `PATCH /skus/:id` de borrador y pantalla de alta por pasos; más la puerta `POST /productos/borrador` y la pantalla de alta directa con fotos opcionales, dos botones independientes, ciclo en el lugar y toast |
| **F5** | **Completa (local, `fake`)** | Libro de stock derivado (`POST /movimientos` idempotente y sin negativos), consulta paginada de SKU, ficha con stock/movimientos/historial, edición ligera con `sku_ediciones`/`producto_ediciones`, `archivar`/`reactivar`/`merge`, y pantallas de ficha y movimiento |
| **F6** | **Completa (local y `dev`)** | Cola IndexedDB con captura, movimiento y foto de Bandeja; política pura en `shared`; backoff y reconciliación; Bandeja con tope `LOTE_MAX_ITEMS`, selección múltiple y descarte explícito; Service Worker del shell cacheado; e2e de Playwright en verde en local y contra `dev` (aceptación 7) |
| **F6.5** | **Completa (local y `fake`)** | `POST /lotes` 202 idempotente, cola `lotes`/`lote_items` con `SKIP LOCKED` en Pg y espejo en memoria, procesador de capturas y de efectos D13, worker con lease/reintentos, SSE con `pg_notify` y respaldo `GET /lotes/:id`, Bandeja que envía por lote y cola de revisión angular |
| **F7** | **Completa y verificada en `dev`** | Auditoría con Top-12 por nivel y pendientes de triage, `GET /metrics/latencies` con p50/p95 por ruta, barrido de ciclo de vida, lotes y `tmp/`, purga de huérfanos por prefijo, `POST /maintenance/purge`, `npm run purge -- --informe` y pantalla de auditoría |
| **F8** | **Completa (local, `fake`)** | Nivel persistente en `configuracion`, preset por `x-session-id`, actividad y promoción P1, `GET/PUT /experience`, `/experience/preset`, `/experience/history`, `/experience/activity`, `autoguardados` CRUD, borradores con promover/archivar/completar y shell `/admin` con nivel, historial, catálogo, inventario, pendientes y aparatos |
| **F9** | **Completa (local y código)** | `code` + `request_id` en toda la cadena, SQLSTATE traducido, CORS exacto, rate limit por IP con `Retry-After`, logs JSON con redacción, Sentry sin SDK en `api`/`web`/`vision` con tags y scrubbing, aviso de privacidad, Worker con pass-through y `verify:smoke` de `no-store` |
| **F10** | **Completa y verificada en `dev`** | `e2e:dev:completo` en verde el 2026-12-05: **35 comprobaciones, 0 fallos** (definitivo 12, variantes 11, lotes 9, offline 3) contra Worker, Neon `dev`, R2 `dev/` y vision real; demo `VEREDICTO: OK` (6/6 altas, 9/9 movimientos, 6/6 capturas); README de arranque para un tercero |

## F0 — Esqueleto y aprovisionamiento

Ya resuelto y no debe rehacerse:

- Workspaces npm `shared`, `backend`, `frontend`; `vision` **no** es workspace npm.
- `package.json` raíz con todos los scripts de gate y operación.
- `GET /health` en `backend/src/routes/health.ts`; `GET /health/db`,
  `/health/vision` y `/health/model-pair` ya existen.
- `scripts/verify-connectivity.ts` (solo lectura, se apoya en `reachable`).
- `scripts/dev.mjs`, `scripts/vision.mjs`, `.railway/railway.ts`,
  `cloudflare/src/worker.ts` y `docs/remote-setup.md`.

## F1 — Datos y contratos (cerrada)

### Lo que ya existía

- `sql/migrations/001_baseline_v2.sql` como única fuente, idempotente y sin tabla
  de seguimiento.
- `backend/src/scripts/migrate.ts` (aplica la línea base; requiere `DATABASE_URL`).
- Repositorios crudos: `Pg/FakeCandidateRepository`, `Pg/FakeInventoryRepository`,
  `Pg/MemoryCaptureRepository` en `backend/src/repos/`.
- Sesión de dispositivo: cookie `__Host-sesion` (`HttpOnly`, `Secure`,
  `SameSite=Lax`, `Path=/`), elevación como `sesiones_dispositivos.elevada_hasta`,
  invitación de un solo uso con consumo atómico (`UPDATE … WHERE consumida_en IS NULL`)
  y revocación.
- Rutas `POST /auth/enrolar`, `/elevar`, `/salir`, `GET /auth/sesion`,
  `POST /auth/invitaciones`, `GET /auth/dispositivos`,
  `DELETE /auth/dispositivos/:id` en `backend/src/routes/auth.ts`.
- Esquemas zod y tipos en `shared/src/` (`schemas.ts`, `types.ts`, `constants.ts`,
  `colors.ts`, `completeness.ts`).

### Lo agregado para cerrar F1

- **Allowlist única de la superficie** en `backend/src/auth/surface.ts`:
  - `SURFACE_RULES` declara la matriz de `00 §3` grupo por grupo con
    `public | session | elevated`.
  - `surfaceMiddleware` se monta en `backend/src/app.ts` después de la sesión y
    antes de los routers; **falla cerrado**: una ruta `/api/v1` no declarada
    responde `404 NO_ENCONTRADO`.
  - `GET /files/:token` solo se declara con `R2_MODE=fake`; con `live` responde 404.
  - Para añadir una ruta nueva: agrega su regla en `SURFACE_RULES` y su caso en
    `backend/src/__tests__/surface.test.ts`. No se pone la autorización en el
    handler.
- **Pruebas de F1**:
  - `backend/src/__tests__/surface.test.ts`: matriz completa, emparejamiento
    exacto por segmentos, default-deny, `files` fake/live, columnas aplicadas
    antes de que el router exista.
  - `backend/src/__tests__/auth.test.ts`: dos pestañas simultáneas consumen una
    invitación una sola vez (`201` + `401`) y dejan una sola sesión.
- **Contrato compartido en el frontend**:
  - `frontend/package.json` declara `@stocky/shared`.
  - `frontend/src/app/invitacion.ts` tipa token y cuerpo de enrolamiento con
    `EnrolarInput`; `frontend/src/app/app.component.ts` lee `#i=…`, lo borra de la
    barra y muestra que la invitación fue detectada.
  - Cambiar un campo de `enrolarSchema` rompe ahora el typecheck de `backend` y
    `frontend` a la vez (aceptación 6).
- **Gate `verify:full` real** en `backend/src/scripts/verify-full.ts`:
  - Aplica la línea base dos veces (idempotencia).
  - Verifica `stock_sku`, `halfvec(768)`, `vector(3)` de `color_lab`, índice HNSW
    `halfvec_ip_ops`, `CHECK` de SKU `ACTIVO`, unicidad parcial de variantes,
    borradores con `{}`, un solo nivel por referencia visual, y la norma L2
    leída de vuelta (`|norma−1| ≤ 1e-3`) y `score ≥ 0.997`.
  - Todo corre en una transacción que termina en `ROLLBACK`: no deja datos de
    prueba en `dev`.
- `backend/src/scripts/baseline.ts` aísla `BASELINE_FILE` para que `verify:full`
  no ejecute el `main()` de `migrate` al importarlo.

### Resultado del gate (2026-12-05)

```text
OK   linea base idempotente         aplicada dos veces sin error
OK   embedding halfvec(768)         tipo=halfvec(768)
OK   color_lab vector(3)            tipo=vector(3)
OK   HNSW halfvec_ip_ops            presente
OK   vista stock_sku                0 filas
OK   SKU ACTIVO completo            aceptado
OK   SKU ACTIVO incompleto          CHECK lo rechaza
OK   BORRADOR con nulls             aceptado con codigo/precio/color en NULL
OK   variantes ACTIVO duplicadas    indice unico parcial las rechaza
OK   dos BORRADOR con {}            aceptados
OK   referencia sin nivel           CHECK la rechaza
OK   referencia con dos niveles     CHECK la rechaza
OK   referencia con un nivel        aceptada
OK   norma L2 leida                 |norma-1|=1.65e-5 (tol 0.001)
OK   score del mismo vector         score=1.000000 (min 0.997)
verify:full: linea base y contrato de F1 verificados (transaccion revertida).
```

`npm run verify:fast` queda en **66 tests** y typecheck en los tres workspaces.

## F2 — Identificación con visión simulada (cerrada en local)

### Backend ya implementado

- `backend/src/vision/fake.ts`: embedding 768d y CIELAB deterministas por bytes.
- `backend/src/decision/engine.ts` y `parameters.ts`: cascada de 10 pasos,
  `version: 4`, umbrales heredados.
- `backend/src/routes/capturas.ts`: `POST /capturas` multipart, drilldown sobre
  la captura persistida (sin nueva inferencia), feedback y `GET /capturas`.
- `backend/src/routes/fotos.ts`: `POST /fotos` y `GET /files/:token` fake.
- Pruebas: `decision.test.ts`, `capturas.test.ts`, `colors.test.ts`,
  `completeness.test.ts`.
- El vector nunca sale al cliente; `metricas` es idéntica entre niveles.

### Agregado para cerrar F2 (frontend)

- `shared/src/presentacion.ts` (exportado por `shared`): tabla pura de las cinco
  salidas (`E0_V`, `E0_M`, `E1`, `CATEGORIAS`, `ALTA_MANUAL`) con su acción
  principal, más `textoDeMotivo` y los agrupadores de candidatos. El servidor
  sigue calculando `salida`: aquí solo se elige la forma de la pantalla.
- `backend/src/__tests__/presentacion.test.ts` (11 pruebas): una fila por salida,
  el conmutador de cada una, E0_V como única confirmación directa, la sugerencia
  `CATEGORIA`, las variantes por `producto_id` y las etiquetas de candidato.
- `frontend/src/app/app.component.ts`: captura con `capture="environment"`,
  compresión local (`foto.ts`, 1600 px y JPEG 0.85), `client_captura_id` fijo por
  foto para idempotencia, enrolamiento con el token del fragmento, y orquestación
  de `identificar`, `confirmar`, `derivar` y `drilldown`.
- `frontend/src/app/resultado.component.ts`: pantalla conmutada por `salida` —
  E0_V con cantidad, E0_M con variantes y `Crear variante`, E1 con galería y
  `Ninguno de estos / Dar de alta`, CATEGORIAS con botones que repiten la
  búsqueda sin resubir la foto, ALTA_MANUAL con la categoría sugerida precargada.
  El escape "Dejar pendiente de triage" (`derivado`) va al final de todas.
- `frontend/src/app/api.ts`: cliente tipado de `POST /capturas`, `drilldown`,
  `feedback`, sesión y enrolamiento, con traducción del sobre `code` +
  `request_id` a texto de UI.
- `ng build` valida las plantillas con `strictTemplates`; `verify:fast` queda en
  **66 tests**.
- El builder de Angular avisa `File '..\shared\src\*.ts' not found in TypeScript
  compilation` al consumir valores de `shared`: los empaqueta pero no los suma a
  su programa. `tsc -p tsconfig.app.json` sí los revisa y `verify:fast` lo
  ejecuta, así que la autoridad de tipos de `shared` sigue siendo `tsc`; no se
  tocó `rootDir` para conservar la configuración del builder.

> Frontera de fase: el guardado del alta (`POST /productos`, F4) y el registro
> del movimiento (`POST /movimientos`, F5) todavía no existen, así que la
> pantalla muestra esa situación explícitamente; el operador nunca queda sin
> salida porque `derivado` está siempre disponible.

## F3 — Visión real (implementada en código)

### Servicio Python (`vision/`)

- `app/config.py`: snapshot de ambiente con límites, calidad y **par de modelos**
  (`VISION_MODEL_PAIR_NAME`, `SEG_REPO`, `EMBED_REPO`, `VISION_EMBED_DIM`...).
- `app/color.py`: sRGB → CIELAB D65; el color se promedia en sRGB y se convierte
  una sola vez.
- `app/quality.py`: varianza del Laplaciano 4-vecinos y brillo normalizado;
  `evaluar_quality` devuelve `{laplaciano, brillo, aceptable}`.
- `app/segmentation.py`: `HeuristicSegmenter` (fondo por borde + Otsu) y
  `OnnxSegmenter` (BEN2). Ambos recortan al objeto y rellenan el fondo con
  `#808080`.
- `app/embedding.py`: `DevEmbedder` (rejilla RGB 16×16), `HeuristicEmbedder`
  (gris 24×32) y `OnnxEmbedder` (DINOv3 ViT-B/16); todos normalizan L2.
- `app/weights.py`: resolución local/URL/Hugging Face; `SEG_FILE`/`EMBED_FILE`
  pueden ser la ruta dentro del repo, el checksum sale de `*_SHA256` o del
  SHA-256 LFS publicado por el repo, y los sidecars `model.onnx_data` se
  descargan y verifican. Sin checksum verificable el backend `onnx` no carga.
- `app/pipeline.py`: decodifica, mide calidad, rechaza temprano, segmenta,
  embebe y firma color; conserva latencias por etapa.
- `app/main.py`: `lifespan` carga una vez; `/health`, `/ready` (503 hasta cargar,
  publica `model_pair` y backends) y `/internal/embed` con errores estables
  `IMAGE_INVALID` (422), `VISION_NOT_READY` (503) y `ACCESO_PUBLICO_NO_PERMITIDO`
  (403). La guarda de dominio público sigue vigente.
- `requirements.txt` es autocontenido (Railpack solo copia ese archivo):
  runtime + `onnxruntime` + `huggingface_hub`. `requirements-dev.txt` sigue
  delgado (sin modelos) y `requirements-runtime.txt`/`requirements-models.txt`
  documentan las dos capas.
- `tests/`: 29 pruebas (color, calidad, segmentación, embedding, contrato y
  salud). `test_contract.py` fija la misma forma JSON para `heuristic` y `dev`;
  `onnx` se prueba en `dev` con pesos.

### Backend

- `backend/src/vision/types.ts` y `http.ts`: `ModelPair`, backends de `/ready` y
  mapeo de `422 IMAGE_INVALID` a `IMAGEN_INVALIDA` sin reintento.
- `backend/src/vision/pair.ts`: `ModelPairGuard` compara los 7 campos del par con
  la fila activa de `modelos_vision`, cachea el éxito y **no** cachea el fallo.
- `POST /capturas` ejecuta el guard antes de inferir, registra `request_id` en el
  log ante un par desalineado o un fallo de visión, y guarda `latencia_ms`
  (`vision`, `busqueda`, `decision`, `total`).
- `GET /metrics/latencies` (elevada): p50/p95 por etapa e
  `inferencias_por_dia` contadas desde `capturas.latencia_ms` (sin cuota).
  `por_ruta` queda vacío hasta la instrumentación HTTP de F7.
- `GET /health/model-pair` compara el par publicado por `vision` con la fila
  activa y responde 503 `misaligned` con el campo culpable.
- `verify:full` añade `checkVision`: en `VISION_MODE=live` exige `/ready`, par
  publicado, backends `onnx`, coincidencia con la base y una imagen PPM sintética
  con embedding 768d normalizado, CIELAB y calidad. En `fake` lo declara omitido.
- `npm run vision:shift`: informe **solo lectura** de `s1`, `gap` y `delta_e` por
  nivel contra la versión anterior de parámetros; no escribe ni cambia umbrales.
- `verify:fast` queda en **86 pruebas**.

### Cierre verificado en `dev` (2026-12-05)

1. `vision` desplegó `b560881` con Python 3.12.16 y `onnxruntime`. La imagen
   instala lo que declara `requirements.txt` (autocontenido); `.python-version`
   fija 3.12.
2. Pesos reales: `SEG_FILE=BEN2_Base.onnx` (`PramaLLC/BEN2`) y
   `EMBED_FILE=onnx/model.onnx` (DINOv3). El SHA-256 sale de la metadata LFS del
   repo y el sidecar `onnx/model.onnx_data` se descarga y verifica.
3. `GET /health/vision` responde 200 `ok`, y `GET /health/model-pair` responde
   200 `dino_v3_vitb16_ben2` (fila activa y `/ready` alineados).
4. `npm run verify:connectivity -- --origin <api dev>`: `api`, `db` y `vision`
   en verde. `npm run verify:full` aplica la línea base y las invariantes de F1
   en Neon `dev`; el `.env` local está en `VISION_MODE=fake`, así que ese
   comando declara omitido el contrato directo de ONNX.
5. Prueba live por la superficie pública: un aparato temporal enrolado con
   invitación, `POST /api/v1/capturas` con una imagen sintética devolvió 201,
   `ALTA_MANUAL`/`cold_start` (catálogo de `dev` vacío) y
   `latencia_ms={"vision":7837,"busqueda":211,"decision":1,"total":8111}`.
   El aparato se revocó y la invitación de prueba se eliminó; la captura queda
   como auditoría.
6. Evidencia de métricas en Neon `dev`: `inferencias_por_dia = [{dia:
   "2026-12-05", n: 1}]` y p50/p95 por etapa (`vision`, `busqueda`, `decision`,
   `total`). El endpoint `GET /metrics/latencies` exige elevación y el
   `ADMIN_PIN` local no es el de `dev`, por eso la evidencia se leyó de la base.
7. `worker` sigue arrancando y saliendo con 0: su consumo `SKIP LOCKED` es F6.5.

> Nota para el operador: cambiar `ADMIN_PIN` no es necesario para esta fase; si
> se quiere consultar `metrics/latencies` desde local, hay que elevar con el pin
> de `dev` o leer `capturas.latencia_ms` con la credencial de Neon `dev`.

## F4 — Alta, fotos y almacenamiento (cerrada en local)

### Lo agregado

- `backend/src/storage/`: `ObjectStorage` con `FakeObjectStorage` (mapa en
  memoria) y `R2ObjectStorage` (S3 compatible, firma SigV4 sin SDK). Claves con
  fecha bajo cada estantería: `(dev/)?tmp/AAAA/MM/DD/<uuid>` y
  `(dev/)?catalogo/AAAA/MM/DD/<uuid>`. `R2_MODE=live` exige endpoint, bucket y
  claves; faltar credenciales es error de configuración.
- `backend/src/routes/fotos.ts`: `POST /fotos` escribe una fila `fotos` con
  `permanente = false` bajo `tmp/` y devuelve `foto_id` + url. El token de
  `GET /files/:token` es un HMAC opaco (no expone `fotos.id` ni la clave) y la
  ruta solo se monta con `R2_MODE=fake`. Los metadatos EXIF/XMP/IPTC se
  eliminan antes de guardar (`backend/src/media/metadata.ts`).
- `backend/src/repos/catalog-pg.ts` y `catalog-fake.ts`: alta transaccional de
  `productos` + primer `skus`, variantes y `patchSku`. Cada foto del alta crea
  una referencia de nivel SKU con el `modelo_vision_id` activo, se gradúa a
  `catalogo/` y `skus.color_lab` se recalcula como medoid de las referencias
  activas en la misma transacción.
- `backend/src/routes/productos.ts`: `POST /productos`, `POST /productos/:id/skus`,
  `POST /skus`, `POST /skus/:id/promover` y `PATCH /skus/:id` (elevado, solo
  completa borradores; identidad con `422 IDENTITY_IMMUTABLE`).
- `backend/src/routes/catalogos.ts`: `GET/POST /categorias`,
  `GET/POST /ubicaciones`, `GET/POST /unidades` (altas de unidad elevadas).
- `shared/src/schemas.ts` y `types.ts`: `categoria_nombre`,
  `ubicacion_nombres`, `skuPatchSchema`, `CatalogWriteResult` y
  `FotoUploadResponse`; `computeFaltantes` es la misma función del alta y de la
  promoción.
- `frontend/src/app/alta.component.ts`: alta en dos pasos (fotos y datos), con
  `faltantes` visibles y guardado incompleto. `ResultadoComponent` emite `alta`
  para alta nueva o `Crear variante`; `AppComponent` monta el formulario.

### Reglas que quedan fijas

- Una foto nueva siempre nace en `tmp/` con `permanente = false`; la graduación
  copia el objeto y actualiza la misma fila a `permanente = true`.
- `skus.color_lab` nunca se teclea: es el medoid de las referencias activas y
  se recalcula al crear o desactivar una referencia.
- Sin `faltantes` vacío no hay promoción (`422 FALTANTES_PENDIENTES`); un SKU
  completo bajo un padre `BORRADOR` espera a que se promueva el padre.
- Un fallo del almacenamiento no deja fila de `fotos`; un fallo de la
  transacción retira las copias a `catalogo/` hechas para ese alta.

### Resultado del gate

`npm run verify:fast` queda en **103 pruebas** y typecheck en los tres
workspaces. `verify:full` agrega dos comprobaciones de F4: el `CHECK` que
rechaza una foto `permanente` bajo `tmp/` y, con `R2_MODE=live`, una escritura
real bajo `dev/` con copia y borrado.

## F5 — Libro de stock, consulta y edición ligera (cerrada en local)

### Lo agregado

- `backend/src/routes/stock.ts`: `POST /movimientos` con `client_movimiento_id`
  idempotente (`201` la primera vez, `200` el replay) y `stock` derivado. Un
  SKU `BORRADOR` o `ARCHIVADO` responde `409 SKU_NO_ACTIVO`; una salida que
  dejaría stock negativo responde `409 STOCK_INSUFICIENTE` sin escribir fila.
  El movimiento guarda `precio_unitario_momento` y `costo_unitario_momento`.
- `backend/src/routes/productos.ts`: `GET /skus` paginado y filtrable (`q`,
  `categoria_id`, `producto_id`, `estado_catalogo`, `estado_ciclo_vida`),
  `GET /skus/:id` con stock, movimientos, historial y capturas recientes,
  `GET /productos`, `GET /productos/:id`, `PATCH /productos/:id`,
  `POST /productos/:id/{merge,archivar,reactivar}` y
  `POST /skus/:id/archivar`. El stock siempre se completa desde
  `inventoryRepo` (vista `stock_sku`), nunca desde una columna cacheada.
- `backend/src/repos/{catalog-pg,catalog-fake}.ts`: `listSkus`,
  `getSkuFicha`, `patchProducto`, `archiveSku`, `archiveProducto`,
  `reactivarProducto` y `mergeProductos`. `patchSku` ahora escribe
  `sku_ediciones` (campos, antes, después, `origen = manual`) en la misma
  transacción; `patchProducto` escribe `producto_ediciones`. Archivar y
  reactivar dejan `sku_estado_historial` y `producto_ediciones`. El merge
  reasigna SKU y referencias de nivel modelo, y borra los padres vacíos.
- `backend/src/repos/pg.ts` y `repos/fake.ts`: `stockOfMany`, `listMovements`
  y `listBySku`. El entorno delgado inyecta el catálogo en el inventario para
  que el stock derivado funcione sin Postgres compartido.
- `shared/src/types.ts` y `schemas.ts`: contratos de `MovimientoResponse`,
  `SkuListItem`, `SkuFichaResponse`, `ProductoDetalleResponse`,
  `productoPatchSchema`, `productoMergeSchema` y `skuListQuerySchema`.
- Frontend: `frontend/src/app/ficha.component.ts` (stock, datos, edición
  ligera, historial) y `movimiento.component.ts` (verbos explícitos con
  `client_movimiento_id` por envío), abiertos desde el resultado con
  `Ver ficha y stock`. `api.ts` expone `registrarMovimiento`, `fichaSku`,
  `listarSkus`, `producto`, `editarSku` y `archivarSku`.
- `verify:full` agrega `checkLedger` dentro de la transacción revertida:
  rechazo del signo incoherente, stock derivado en `stock_sku`, UNIQUE del
  `client_movimiento_id` y fila de `sku_ediciones` con su origen.

### Reglas que quedan fijas

- El stock nunca se almacena: es la suma de `movimientos` y se lee de
  `stock_sku`. La concurrencia bloquea la fila del SKU; el replay por
  `client_movimiento_id` no duplica.
- `PATCH /skus/:id` es elevado y solo toca `precio`, `costo_referencia`,
  `atributos`, `unidad_id` (con stock 0) y `color_hex`. `codigo`,
  `producto_id`, `foto_ids` en `ACTIVO` y los vectores responden
  `422 IDENTITY_IMMUTABLE`; un `BORRADOR` sí añade imágenes.
- Archivar un producto arrastra en la misma transacción sus SKU `ACTIVO`;
  reactivar el padre no reactiva variantes y un `BORRADOR` se promueve, no se
  reactiva. La variante archivada se reusa promoviéndola (`codigo` es UNIQUE).
- `merge` conserva las referencias de nivel SKU (viajan con el SKU), reasigna
  las de nivel modelo y elimina solo padres sin SKU ni referencias.

### Resultado del gate

`npm run verify:fast` queda en **116 pruebas** y typecheck en los tres
workspaces. `verify:full` incorpora `checkLedger`; la corrida contra Neon `dev`
quedó en verde en F7, con 32 comprobaciones.

## F6 — Cola offline y Bandeja (cerrada en local)

### Lo agregado

- `shared/src/offline.ts` (exportado por `shared`): política **pura** de la
  cola. `clasificarFalloCola` separa `reintentar`, `fallo_terminal` y
  `decision_humana`; `trasFallo` aplica el backoff acotado (1 s → 2 s → … →
  60 s, máximo `MAX_INTENTOS_COLA`); `accionBandeja`, `liberaFotoDeBandeja`,
  `elegirDescartePorCuota`, `contarCola` y `antiguedadTexto` concentran las
  reglas de D31. El navegador no decide nada que no esté aquí.
- `frontend/src/app/offline/cola.ts`: único almacén IndexedDB
  (`stocky-offline`). Tres tipos en el mismo store (`captura`, `movimiento`,
  `bandeja`), más `meta` (último `flags.puede_lote`) y `resultados` (las
  respuestas ya resueltas). Si la cuota del navegador se llena, descarta el
  pendiente más antiguo que **no** sea de la Bandeja y lo informa; una foto de
  la Bandeja solo se libera por acción explícita o por captura resuelta.
- `frontend/src/app/offline/cola-offline.service.ts`: sincronización
  secuencial (sin paralelismo por elemento) al recuperar red o foco, con un
  único temporizador de reintento por el `proximo_intento_en` más cercano y el
  mismo `client_captura_id`/`client_movimiento_id`. `VALIDACION`/`IMAGEN_INVALIDA`
  quedan `failed` sin reintento; `409`, `401` y `403` piden decisión humana.
  El último `flags` de una captura se persiste para que la Bandeja sobreviva a
  recargar sin inventar el nivel.
- `frontend/src/app/cola.component.ts`: estado `pending` visible con contador,
  antigüedad por elemento, error del último fallo y descarte con confirmación
  antes de sincronizar.
- `frontend/src/app/bandeja.component.ts`: tope `LOTE_MAX_ITEMS` desde
  `shared`, antigüedad por foto, estados `capturada`/`en_lote`/`fallida`,
  selección múltiple con barra contextual para enviar o descartar el bloque y
  descarte individual confirmado. Al llegar al tope la acción principal es
  enviar.
- `frontend/src/app/app.component.ts`: la captura sin red se encola con su
  `client_captura_id` en vez de perderse; con `puede_lote` se puede añadir a la
  Bandeja, y los resultados resueltos se pueden abrir desde la pantalla
  inicial. `frontend/src/app/movimiento.component.ts` encola el movimiento con
  su `client_movimiento_id` cuando el fallo es de red.
- `frontend/public/sw.js` + `frontend/src/main.ts`: Service Worker del shell
  (red primero en navegación, cache primero en assets, sin tocar `/api/*` ni
  `/files/*`). Se registra solo en contexto seguro fuera de `localhost`, y el
  build lo copia a `dist/browser/sw.js`.

### Reglas que quedan fijas

- La Bandeja solo se abre con `puede_lote` verdadero. Si el nivel baja con
  fotos dentro, se envían igual (en F6 como capturas individuales) y ninguna se
  descarta sola.
- En F6 la Bandeja se resuelve con `POST /capturas` individuales: el lote real
  `POST /lotes`, el worker y el SSE llegan en F6.5. La cola ya guarda los
  `client_*_id` que ese lote reutilizará.
- El descarte es siempre explícito y con confirmación; la única excepción es la
  cuota local, que retira el pendiente más antiguo y nunca una foto de Bandeja.
- `backend/src/experience.ts` lee `configuracion.nivel_experiencia` al arrancar
  (`server.ts`), así que el nivel persistente manda sobre el default en
  memoria. `GET /experience` y la escritura del nivel siguen en F8; por eso
  `puede_lote` llega por `CapturaResponse.flags` y se guarda en IndexedDB.

### E2e de Playwright

- `@playwright/test` está en `devDependencies` y Chromium quedó instalado con
  `npx playwright install chromium`.
- [`playwright.config.ts`](../playwright.config.ts) sirve
  `frontend/dist/browser` con [`scripts/serve-dist.mjs`](../scripts/serve-dist.mjs)
  (fallback de SPA, `sw.js` sin cache) y fuerza el Service Worker con `?sw=1`;
  `http://127.0.0.1` es contexto seguro.
- [`e2e/offline.spec.ts`](../e2e/offline.spec.ts): dos pruebas locales con API
  mockeado.
  1. Captura sin red → aparece la cola → recarga sin red (shell desde el SW e
     IndexedDB intacto) → reconexión con backoff vencido → una sola captura
     aceptada.
  2. Bandeja: la primera captura fija `puede_lote`, dos fotos sobreviven a
     recargar, se selecciona una, se descarta con confirmación sin un solo POST
     y la restante se envía.
- [`e2e/offline-dev.spec.ts`](../e2e/offline-dev.spec.ts): la aceptación 7 real
  contra el Worker de `dev`. Se salta solo si faltan `E2E_ORIGIN` y
  `E2E_TOKEN`; nunca apunta a producción.
- [`scripts/e2e-dev.mjs`](../scripts/e2e-dev.mjs): bootstrap y limpieza del
  e2e de `dev`. Crea la invitación de un solo uso en Neon `dev` (no imprime el
  token), lanza Playwright con `E2E_DEV_ONLY=1` —sin el servidor estático
  local— y en `finally` revoca la sesión y borra la invitación.
- `e2e/soporte.ts` genera un PNG 512×512 texturado: la vision real exige
  `laplaciano ≥ 30` y brillo en `[0.12, 0.95]`, y un píxel plano daba
  `IMAGEN_INVALIDA` antes de que la captura se resolviera.

### Resultado del gate

- `npm run verify:fast`: **131 pruebas** (15 nuevas de la política offline y
  del nivel persistente) y typecheck en los tres workspaces. Se ejecutó dos
  veces seguidas para comprobar estabilidad; `backend/vitest.config.ts` usa un
  solo fork porque en Windows tinypool cerraba un worker a mitad de la corrida.
- `npm run e2e`: construye el frontend y corre Playwright local; **2 passed, 1
  skipped** (la de `dev`, que se salta sin credenciales).
- `npm run e2e:dev`: **1 passed** contra `dev` real el 2026-12-05. La corrida
  creó su invitación, enroló un aparato temporal, cortó la red, recargó con el
  shell del Service Worker, reconectó, replicó la captura y dejó 0 invitaciones
  y 0 sesiones activas de prueba.
- `dist/browser/sw.js` se genera en el build.

La aceptación 7 queda **verificada contra `dev`**: Worker de Cloudflare, `api`
en `711631b`, Neon `dev`, nivel `intermedio` y vision real respondiendo. El
único insumo manual es `DATABASE_URL` de Neon `dev` en `.env`; el resto lo
orquesta [`scripts/e2e-dev.mjs`](../scripts/e2e-dev.mjs).

## F6.5 — Lotes, worker y SSE (cerrada en local)

### Lo agregado

- `shared`: `LOTE_ESTADOS`, `LoteCredencial`, `LOTE_ERROR_CODE_PATTERN`,
  `loteItemReintenta`/`esLoteItemErrorCode`/`LOTE_ITEM_ERROR_CODES_REINTENTABLES`
  (lista cerrada de D30) y los tipos `LoteApi`, `LoteItemApi`,
  `LoteCreateResponse`, `LoteItemsResponse` y `LoteProgresoEvento`. Los payloads
  se validan con `loteCapturaPayloadSchema` y `loteEfectoPayloadSchema`, un
  discriminado por `payload.operacion` con las cinco operaciones de D13.
- `backend/src/repos/lotes-pg.ts`: cola real sobre `lotes`/`lote_items`.
  `create` es idempotente por `client_lote_id` (`ON CONFLICT DO NOTHING` y
  devuelve el original, I19); `claimNext` usa `FOR UPDATE SKIP LOCKED`;
  `completeItem`/`failItem`/`omitirItem` recalculan contadores y estado en la
  misma transacción y publican con `pg_notify`; `releaseExpiredLeases` devuelve
  a `PENDIENTE` con `intentos + 1`; `reintentar` solo toca códigos
  reintentables; `cancelar` omite lo pendiente y deja `CANCELADO`.
- `backend/src/repos/lotes-fake.ts`: espejo en memoria con la misma máquina de
  estados para `verify:fast`; `backend/src/repos/lotes-events.ts` da el bus de
  eventos (`MemoryLoteEvents` y `PgLoteEvents` con un `LISTEN` dedicado).
- `backend/src/lotes/processor.ts`: procesa un ítem. En `capturas` reutiliza
  `POST /capturas` (embedding, calidad, decisión v4) y escribe la fila con
  `lote_item_id`; un replay del mismo `client_item_id` termina `OMITIDO`. En
  `efectos` aplica `movimiento`, `alta_rapida` (siempre `BORRADOR`),
  `promover`, `archivar` y `feedback`; `codigoDeFallo` traduce cualquier fallo a
  la lista cerrada, con `BLOQUEO_TRANSITORIO` para lo no reconocido.
- `backend/src/lotes/runner.ts`: consumidor con concurrencia 1–2, `paso()`,
  `procesarPendientes()` y barrido periódico de leases. `worker.ts` comprueba
  el par de modelos al arrancar como diagnóstico y **sigue** aunque `vision`
  esté dormido (cada ítem lo reintenta); sin `DATABASE_URL` sale con 0 solo en
  modo local, y con `DB_MODE=postgres`/`NODE_ENV=production` falla para que la
  configuración rota sea visible.
- `backend/src/routes/lotes.ts`: `POST /lotes` 202 con las guardas de encolado
  (`NIVEL_INSUFICIENTE`, `OPERACION_NO_PERMITIDA`, `LOTE_NO_CONFIRMADO`,
  `LOTE_DEMASIADO_GRANDE`, `client_item_id` repetido) resueltas antes de crear
  filas; `GET /lotes`, `/lotes/:id`, `/lotes/:id/items`, `/lotes/:id/eventos`
  (SSE con latido y evento inicial), `/reintentar` y `/cancelar`.
- `backend/src/catalog/prepare.ts`: `prepareAnalyses` extraído del alta para
  que el ítem `alta_rapida` analice y gradúe fotos con el mismo código.
- Frontend: `api.ts` gana `crearLote`, `lote`, `loteItems` y `eventosLote`
  (`EventSource` con cookie); la Bandeja sube cada foto con `POST /fotos` y
  envía un solo `POST /lotes` con `client_lote_id` determinista; el progreso
  llega por SSE y cae a `GET /lotes/:id` si el stream se corta; la foto se
  libera con `OK`/`OMITIDO` y se conserva con `ERROR`. `revision.component.ts`
  es la cola de revisión: confirmación explícita que genera el lote de efectos
  con operaciones `feedback` y `lote_origen_id`.

### Reglas que quedan fijas

- El lote de capturas **no escribe efectos**: solo produce filas en `capturas`
  con `lote_item_id`; movimientos, altas y estados solo los aplica un lote de
  efectos confirmado (`confirmado_en` obligatorio).
- `client_lote_id` es único global y repetirlo devuelve el original sin
  fusionar contenido; `client_item_id` es único dentro de su lote.
- El worker aplica con credencial de servicio, sin contexto de operador; el
  `credencial` del lote solo registra procedencia.
- Los códigos terminales (`SKU_NO_ACTIVO`, `STOCK_INSUFICIENTE`,
  `FALTANTES_PENDIENTES`, `REFERENCIA_INEXISTENTE`, `IMAGEN_INVALIDA`) no se
  reintentan aunque queden `intentos`; `OMITIDO` cubre cancelación y replay.

### Resultado del gate

- `npm run verify:fast`: **145 pruebas** (14 nuevas en
  [`lotes.test.ts`](../backend/src/__tests__/lotes.test.ts)) y typecheck en los
  tres workspaces.
- `npm run verify:full` añade `checkLotes`: ejecuta la sentencia real de
  reclamo (`UPDATE … FROM` con `RETURNING` calificado) dentro de la
  transacción revertida, para que un `id` ambiguo no vuelva a pasar el gate.
- `npm run e2e`: **2 passed, 1 skipped**; la Bandeja ahora ejercita
  `POST /fotos` + un único `POST /lotes` y la liberación por ítem `OK`.
- `ng build` valida las plantillas de `revision.component.ts` y de la Bandeja.
- Novedad de entorno: `SSE_HEARTBEAT_MS`, `WORKER_POLL_MS`,
  `WORKER_LEASE_SEG`, `WORKER_CONCURRENCY`, `WORKER_MAX_INTENTOS` y
  `LOTE_RETENCION_DIAS` se leen de configuración; los ejemplos ya los declaran.

> Frontera de fase: el worker real con `SKIP LOCKED` y el SSE con `pg_notify`
> se ejercen en `verify:full`/`dev`; en local la misma máquina de estados corre
> en memoria. La purga de lotes cerrados sigue en F7.

## F7 — Auditoría, purga y métricas (cerrada en local)

### Lo agregado

- `shared/src/types.ts` y `schemas.ts`: `CapturaAuditoria`,
  `PendienteTriageApi`, `MetricasLatenciaResponse`, `PurgaReportApi` y
  `capturasListQuerySchema`/`purgaSchema`. `shared/src/autoguardado.ts` añade
  `depurarFotoIds`, que descarta un `foto_id` ya barrido al reabrir un
  formulario guardado.
- `backend/src/routes/capturas.ts`: `GET /capturas` (elevado) devuelve el
  **Top-12 con `nivel`**, `foto_id`, `medios_retirados_en` y `latencia_ms`;
  acepta filtros `decision`, `salida`, `motivo` y `pendientes=1`. El pendiente
  de triage conserva la decisión original, muestra `antiguedad_dias`,
  `medios_retirados` y `resuelto` (un feedback posterior), y nunca reescribe
  `capturas` (I29).
- `backend/src/repos/{pg.ts,fake.ts}`: `CaptureRecord.medios_retirados_en`,
  filtros de auditoría y `listPendientes()` enriquecido. En Pg la resolución se
  calcula con `EXISTS` sobre `captura_feedback`; el espejo en memoria replica la
  misma regla.
- `backend/src/metrics/http-latency.ts`: ventana en memoria por ruta
  normalizada (`METHOD /api/v1/skus/:id`), montada antes de los routers.
  `GET /metrics/latencies` la publica como `por_ruta` (p50/p95) junto a
  `por_etapa`; no hay tabla ni servicio extra porque `api` corre en una sola
  instancia.
- `backend/src/maintenance/purge.ts`: barrido con modo informe. Orden:
  `activo` → `agotado` a los 60 días sin stock (`purgar_desde` +30 días) →
  `purgado` borrando referencias de nivel SKU y solo los objetos que quedan
  libres; lotes cerrados a `LOTE_RETENCION_DIAS`; `tmp/` con sellado atómico de
  la captura (`foto_id = NULL` + `medios_retirados_en`), borrado de `fotos` y
  después del objeto; revisión de huérfanos por prefijo, solo `tmp/`.
- `backend/src/routes/maintenance.ts` y `backend/src/scripts/purge.ts`:
  `POST /maintenance/purge` (elevado) y `npm run purge`
  (`-- --informe` no escribe, `-- --huerfanos` añade la revisión trimestral).
- `backend/src/storage/{types,fake,live}.ts`: `list(prefix)`. En R2 usa
  `ListObjectsV2` firmado y paginado; `catalogo/` nunca se lista.
- `backend/src/scripts/verify-full.ts`: `checkPurga` comprueba el sello de
  medios, el `CHECK` que impide sellar con foto viva, que el barrido respeta
  referencias y fotos de ubicación, que la purga conserva la referencia padre y
  que borrar lotes deja la captura con `lote_item_id = NULL`. `checkStorage`
  verifica el listado por prefijo.
- Frontend: `auditoria.component.ts` con PIN de elevación, filtros, detalle de
  candidatos y lista de pendientes; `api.ts` añade `elevar`, `listarCapturas`,
  `pendientes`, `metricasLatencia` y `purgar`.

### Reglas que quedan fijas

- Un pendiente de triage no crea producto, SKU ni movimiento, y el pixel
  retirado no impide revisarlo: la fila conserva decisión, motivo y `scores`.
- `capturas` se escribe una vez; la resolución de un pendiente es un nuevo
  `captura_feedback`, no una mutación de la captura.
- El barrido de `tmp/` sella y borra en la misma transacción; si el `RESTRICT`
  de una referencia inesperada falla, conserva fila y objeto y lo anota.
- La purga nunca toca referencias de nivel producto ni objetos compartidos por
  otra referencia o `ubicacion_fotos`.

### Resultado del gate

- `npm run verify:fast`: **152 pruebas** (7 nuevas en
  [`maintenance.test.ts`](../backend/src/__tests__/maintenance.test.ts)) y
  typecheck en los tres workspaces.
- `ng build` valida las plantillas de `auditoria.component.ts`.
- `npm run verify:full` en verde contra Neon `dev` el 2026-12-05: **32
  comprobaciones**, incluidas `retencion sella captura`, `CHECK medios
  retirados`, `barrido respeta referencias`, `ciclo marca agotado`, `purga
  conserva referencia padre`, `purga de lotes conserva captura` y `listado por
  prefijo tmp/`. Todo corre en la transacción revertida.
- `npm run purge -- --informe` contra `dev` informa cero candidatos sin
  escribir; el modo `aplicar` queda para la ventana programada.
- `npm run smoke:f7` en vivo contra `dev` (revision `4cb709c`): **19
  comprobaciones en verde**. Cubre salud por Railway y por el Worker
  (`/health`, `/health/db`, `/health/vision`, `/health/model-pair`),
  enrolamiento por el Worker, `403 ELEVACION_REQUERIDA` sin elevación,
  `POST /maintenance/purge` en modo informe elevado, `GET /capturas?pendientes=1`,
  barrido informe con cero candidatos y `apply` sin errores, un huérfano `tmp/`
  borrado bajo un prefijo aislado `dev/f7-smoke-<uuid>/` y su par `catalogo/`
  intacto.
  El smoke crea su propia invitación y sesión, eleva esa misma fila de sesión
  de forma temporal, revoca y borra todo en `finally`, y nunca imprime tokens.
- La app descarta `foto_id` barridos con `depurarFotoIds`. El cableado quedó
  cerrado en la tanda de deuda: `GET /autoguardados` filtra al leer contra
  `fotosExistentes` (ver *Deuda técnica — tanda rápida*).

## F8 — Niveles de experiencia y administración (cerrada en local)

### Lo agregado

- `backend/src/experience.ts`: `ExperienceService` con nivel persistente
  (`configuracion.nivel_experiencia`), cifras de promoción
  (`configuracion.nivel_promocion`, default 5/20/20/1), actividad acumulada
  (`nivel_actividad`), preset por `x-session-id` y historial
  (`nivel_experiencia_historial`). Sin base corre en memoria para
  `verify:fast`; con Pool escribe las mismas tablas. `evaluarPromocion` es
  pura y `registrarActividad` promueve a `intermedio` con
  `origen = p1_automatico` y `rol = sistema` cuando se cumplen las tres cifras.
- `backend/src/routes/experience.ts`: `GET /experience`, `PUT /experience`
  (elevada; `selector_autorizado`), `PUT /experience/preset` (session),
  `GET /experience/history` (elevada) y `POST /experience/activity`. El preset
  se limpia en `POST /auth/salir` y nunca cambia el persistente.
- `backend/src/repos/autoguardado.ts`: `Memory/PgAutoguardadoRepository`.
  `backend/src/routes/autoguardados.ts`: `GET/POST/PATCH/DELETE`
  `/autoguardados`, con sesión de dispositivo. Es el formulario de alta en
  curso, compartido entre la app y `/admin`; no es un borrador de catálogo.
- Actividad automática: una captura resuelta suma `capturas`, cada alta o
  variante suma `altas` y abrir una ficha suma `consultas`. Nunca bloquea la
  respuesta.
- Autorización de borradores: `PATCH /skus/:id` pasa a `session` en la
  superficie y el handler exige elevación cuando el SKU ya no es `BORRADOR`.
  Completar un borrador y promoverlo van con sesión de dispositivo; editar un
  `ACTIVO`, fusionar y purgar siguen exigiendo `ADMIN_PIN`.
- Frontend: `api.ts` gana experiencia, preset, actividad, historial,
  autoguardado, promoción, dispositivos, invitaciones y fusión; manda
  `x-session-id` desde `sessionStorage` en las rutas que cambian `flags`.
  `borradores.component.ts` lista los `BORRADOR` con antigüedad y permite
  promover, archivar y añadir foto; se usa en la app y en `/admin`.
  `admin.component.ts` es el shell `/admin` con pestañas de nivel (actividad,
  cifras de P1, preset, historial), catálogo (borradores y fusión), inventario,
  pendientes (auditoría) y aparatos (invitación de 72 h y expulsión).
  `alta.component.ts` guarda y restaura el formulario en `autoguardados` y lo
  marca `aplicado` al guardar.

### Reglas que quedan fijas

- El nivel persistente solo lo escribe la sesión elevada. El preset de pestaña
  no toca el persistente ni el historial y expira al cerrar sesión.
- Un bloqueo por nivel responde `NIVEL_INSUFICIENTE`, nunca un `403` de
  permisos; los lotes se habilitan desde `intermedio`.
- P1 se lee de `configuracion.nivel_promocion`, no de constantes duplicadas.
- Un borrador no aparece en identificación, no admite movimientos y su única
  salida a `ACTIVO` es `POST /skus/:id/promover` con `faltantes` vacío.
- El autoguardado es efímero y no participa en identificación ni stock.

### Resultado del gate

- `npm run verify:fast`: **160 pruebas** (8 nuevas en
  [`experience.test.ts`](../backend/src/__tests__/experience.test.ts)) y
  typecheck en los tres workspaces.
- `npm run build --workspace @stocky/frontend`: `ng build` valida las
  plantillas de `admin.component.ts`, `borradores.component.ts` y del
  autoguardado en `alta.component.ts`.
- `npm run verify:full` en verde contra Neon `dev`: **32 comprobaciones**, sin
  cambios en el contrato de F1–F7.
- La matriz de superficie cambió en un solo punto: `PATCH /skus/:id` es
  `session` y el handler eleva para un SKU ya `ACTIVO`; el resto de la matriz
  de 00 §3 sigue igual.

## F9 — Endurecimiento (cerrada en local)

### Lo agregado

- `shared/src/constants.ts`: `DEMASIADAS_PETICIONES: 429` en la lista cerrada
  de `API_ERROR_CODES`.
- `backend/src/observability/redact.ts`: redacción central. Oculta claves
  sensibles (`token`, `password`, `authorization`, `DATABASE_URL`, `cookie`…),
  resume un vector de 32+ números a `[VECTOR n dimensiones]`, un `Buffer` a
  `[BINARIO n bytes]` y recorta la profundidad.
- `backend/src/observability/logger.ts`: `logJson` escribe una línea JSON a
  stdout/stderr con la redacción aplicada; `installRedactingConsole()` envuelve
  el console global (idempotente) para los logs de terceros.
- `backend/src/observability/sqlstate.ts`: mapa SQLSTATE → `code` estable
  (`23505 → CONFLICTO`, `23503 → REFERENCIA_INEXISTENTE`, `23514/22P02 →
  VALIDACION`, `40001/40P01/55P03/57014 → BLOQUEO_TRANSITORIO`). Lo que no
  está en el mapa sigue siendo `500 ERROR_INTERNO` sin filtrar el texto de la
  base.
- `backend/src/observability/sentry.ts`: reporter sin SDK sobre el endpoint de
  envelopes. Un solo proyecto con tags `service` y `environment`, `request_id`
  en las etiquetas, `extra` redactado y claves prohibidas (`request`,
  `response`, `body`, `headers`, `foto`, `photo`, `image`) eliminadas. Sin
  `SENTRY_DSN` el reporter queda `enabled=false` y no envía nada.
- `backend/src/middleware/rate-limit.ts`: ventana fija en memoria por IP con
  `RATE_LIMIT_WINDOW_MS` y `RATE_LIMIT_MAX`; las sondas `/health*` y `/files/*`
  no consumen cupo. El rechazo es `429 DEMASIADAS_PETICIONES` con `Retry-After`.
- `backend/src/app.ts`: rate limit antes de la sesión; el manejador de errores
  traduce SQLSTATE, registra JSON y envía a Sentry con `request_id`, método,
  ruta y estado.
- `backend/src/server.ts` y `backend/src/worker.ts`: instalan la redacción y el
  reporter desde el arranque; el worker también captura su fallo fatal.
- `backend/src/scripts/verify-smoke.ts`: comprueba salud 200 y que
  `/api/v1/auth/sesion` sin cookie responde `401` con `Cache-Control: no-store`,
  `x-request-id` y `code = NO_AUTENTICADO`. Es solo lectura.
- `cloudflare/src/worker.ts`: el 502 de `API_NO_DISPONIBLE` ahora incluye
  `request_id` y `x-request-id`; el pass-through de `text/event-stream` y
  `Set-Cookie` no se toca. Sin dominio propio (D36) no hay Cache Rule `Bypass`:
  la protección es el `no-store` del API.
- `frontend/src/app/observability.ts`: reporter de Sentry para el navegador,
  leído de `<meta name="sentry-dsn">`; `SentryErrorHandler` de Angular más
  `error` y `unhandledrejection` globales. Sin DSN no se inicializa.
- `frontend/src/app/aviso-privacidad.component.ts`: aviso mínimo (qué se
  fotografía, dónde se guarda, cuánto se conserva, sin identidad de persona),
  abierto desde la app.
- `vision/app/observability.py`: logs JSON con formatter propio, Sentry sin SDK
  con tags y scrubbing, y `capture_exception` en el middleware de FastAPI y en
  el fallo de `/internal/embed`. `main.py` añade `x-request-id` y
  `Cache-Control: no-store` a todas las respuestas.
- `vision/tests/test_observability.py`: 4 pruebas de redacción, evento, DSN y
  el no-op sin DSN.

### Reglas que quedan fijas

- Un log o un evento nunca contiene una foto, un vector ni un token; la
  redacción es la misma para `api`, `worker`, `web` y `vision`.
- Sin `SENTRY_DSN` no se inicializa Sentry ni se abre una conexión, en ninguno
  de los tres servicios.
- Un error de Postgres solo se traduce si su SQLSTATE está en el mapa; el resto
  no revela el texto de la base al cliente.
- `/api/*` no se cachea: lo garantiza el `no-store` del API; la Cache Rule
  `Bypass` llega el día que exista un dominio propio en una zona.
- El rate limit no cuenta las sondas de salud ni los preflight.

### Resultado del gate

- `npm run verify:fast`: **172 pruebas** (12 nuevas en
  [`harden.test.ts`](../backend/src/__tests__/harden.test.ts)) y typecheck en
  los tres workspaces.
- `npm run build --workspace @stocky/frontend`: `ng build` valida el aviso de
  privacidad y el `ErrorHandler`.
- `npm run cf:typecheck`: el Worker compila con el nuevo sobre de error.
- `npm run vision:test`: **41 pruebas** (4 nuevas de observabilidad).
- `npm run iac:typecheck`: `.railway/railway.ts` compila con las claves Sentry.
- Proyecto Sentry **`stocky-mvp`** (organización `enunclick`) creado con un solo
  DSN compartido. La verificación end-to-end se hizo con la API en ejecución y
  el reportero real: el error temporal quedó como **`STOCKY-MVP-2`** con tags
  `service=api` y `environment=local`.
- El DSN vive en el `.env` local (git-ignored), en el `<meta name="sentry-dsn">`
  de [`frontend/src/index.html`](../frontend/src/index.html) y las claves
  `SENTRY_*` están declaradas en
  [`.railway/railway.ts`](../.railway/railway.ts) como `preserve()` o
  referencias al backend. Los valores de cada ambiente se cargan en el panel de
  Railway; no se versiona ningún secreto de lectura.
- Verificación en `dev`: el error real de la API llegó como issue con
  `environment=dev`, `service=api`, `request_id` y `release`; la sonda temporal
  se retiró. En la PWA, `error` y `unhandledrejection` llegaron con
  `service=web` y `environment=dev`. El reporter del navegador usa autenticación
  por query string y `text/plain` para evitar el preflight CORS de
  `x-sentry-auth`.
- `npm run verify:smoke` sigue siendo comprobación de despliegue.

## F10 — Cierre y verificación (cerrada y verificada en `dev`)

### Lo agregado

- `shared/src/demo.ts`: generador **puro y determinista** del catálogo sintético
  (`generarCatalogoDemo`, `crearAleatorio`, `resumenDemo`). Mulberry32 sembrado
  con FNV-1a: la misma semilla produce exactamente el mismo plan, sin
  `Math.random` ni reloj. Se exporta desde `shared`.
- [`backend/src/__tests__/demo.test.ts`](../backend/src/__tests__/demo.test.ts):
  cuatro pruebas que fijan la reproducibilidad (misma semilla → mismo catálogo,
  semillas distintas → catálogos distintos, sin `Math.random`, tres productos,
  seis variantes de dos fotos y libro inicial bien formado). `verify:fast` pasa
  de 172 a **176 pruebas**.
- [`scripts/dev-api.ts`](../scripts/dev-api.ts): arnés común de los e2e y la
  demo. Enrola un aparato temporal por el Worker, eleva su fila de sesión,
  fija el preset `intermedio`, sube fotos, crea capturas y lee el progreso.
  `limpiarContexto` borra solo las filas creadas (capturas, lotes, movimientos,
  referencias, fotos, SKUs y productos) y los objetos de R2 cuando hay
  credenciales live; sin `R2_MODE=live` conserva las filas para no dejar objetos
  huérfanos en `catalogo/` (D33/I34). `cerrarSesion` permite conservar los datos.
- [`scripts/dev-e2e.ts`](../scripts/dev-e2e.ts): los cuatro escenarios de F10
  contra `dev`, seleccionables con `--escenario=`:
  - `definitivo`: cold start cuando la base no tiene SKUs activos, alta con dos
    fotos, entrada, venta rechazada, venta válida, recaptura, auditoría elevada
    con Top-12 por nivel, edición con snapshot intacto, identidad inmutable y
    purga informe.
  - `variantes`: tres altas rápidas `BORRADOR`, merge a un padre con tres
    variantes y referencias intactas, venta en borrador `409`, completar y
    promover, y venta liberada con stock 0.
  - `lotes`: tres fotos (una plana), `POST /lotes` 202, progreso por SSE, lote
    `PARCIAL` 2 `OK` / 1 `ERROR` con `IMAGEN_INVALIDA`, y conteo de movimientos
    y productos sin cambios.
  - `offline`: tres reintentos con el mismo `client_captura_id` y con el mismo
    `client_movimiento_id` dejan una sola fila por tabla y stock 1.
- [`scripts/demo.ts`](../scripts/demo.ts): demo reproducible con `--semilla` y
  `--conservar`. Genera fotos PNG distintas por variante, da de alta el catálogo
  del plan, aplica su libro inicial, recaptura cada pieza y termina con
  `VEREDICTO: OK` o `VEREDICTO: FALLA`. Por defecto limpia lo creado.
- [`e2e/soporte.ts`](../e2e/soporte.ts): `fotoPlana()`, un PNG de un solo color
  que la vision real rechaza con `IMAGEN_INVALIDA` (Laplaciano 0). Es la tercera
  foto del escenario `lotes`.
- Scripts raíz: `npm run e2e:dev:completo` y `npm run demo`.
- [`README.md`](../README.md): guía de arranque para un tercero, con
  arquitectura, requisitos, variables, gates, e2e, demo, puesta en marcha de
  `dev`, operación y problemas comunes.

### Reglas que quedan fijas

- La demo es reproducible por semilla: los valores del catálogo y las fotos
  salen del plan; solo los identificadores añaden la marca de la corrida para
  que dos ejecuciones no colisionen.
- Todo escenario de `dev` enrola su propio aparato, eleva esa misma sesión y
  limpia solo sus filas; nunca usa producción ni imprime tokens.
- El escenario `lotes` fija el preset `intermedio` porque el seed persistente es
  `principiante` y en ese nivel la Bandeja no se abre (D34).
- La parte de navegador del criterio offline sigue en
  [`e2e/offline-dev.spec.ts`](../e2e/offline-dev.spec.ts) (`npm run e2e:dev`);
  el escenario `offline` de `dev-e2e` cubre la idempotencia de la API.
- Cold start se exige solo cuando `dev` no tiene SKUs `ACTIVO`; si el catálogo
  tiene datos, el escenario lo declara y la aserción queda diferida a una base
  vacía, nunca se simula borrando catálogo real.

### Cobertura de las aceptaciones de F10

| # | Criterio | Dónde se cubre |
|---|---|---|
| 1 | `verify:full` falla rápido sin credenciales | [`backend/src/scripts/verify-full.ts`](../backend/src/scripts/verify-full.ts) |
| 2 | E2E definitivo dentro de `dev` | `npm run e2e:dev:completo -- --escenario=definitivo` |
| 3 | Variantes: tres borradores, merge y venta liberada | `--escenario=variantes` |
| 4 | Offline: una fila por tabla tras tres reintentos | `--escenario=offline` + [`e2e/offline-dev.spec.ts`](../e2e/offline-dev.spec.ts) |
| 5 | Lote `PARCIAL` 2 `OK` / 1 `ERROR` sin movimientos | `--escenario=lotes` |
| 6 | Demo con semilla imprime su veredicto | `npm run demo` |
| 7 | `verify:smoke` de solo lectura | [`backend/src/scripts/verify-smoke.ts`](../backend/src/scripts/verify-smoke.ts) |
| 8 | Criterios cubiertos o diferidos | esta sección |
| 9 | README de arranque para un tercero | [`README.md`](../README.md) |

### Resultado del gate

- `npm run verify:fast`: **176 pruebas** y typecheck en los tres workspaces.
- Los scripts se revisaron con `tsc --noEmit --strict`; el único diagnóstico era
  el de `Buffer` en [`backend/src/storage/live.ts`](../backend/src/storage/live.ts:139),
  ajeno a F10 y corregido en la tanda de deuda, que dejó `typecheck:strict` en
  cero y lo sumó a `verify:fast`.
- **Corrida live del 2026-12-05** contra `https://stocky.elingerojo.workers.dev`,
  Neon `dev`, R2 `dev/` y vision real: `npm run e2e:dev:completo` terminó con
  **35 comprobaciones y 0 fallos**.
  - `definitivo` (12): catálogo vacío → `ALTA_MANUAL`/`cold_start`; alta con dos
    fotos `ACTIVO` sin `faltantes`; entrada 2; venta de 5 `409
    STOCK_INSUFICIENTE`; venta válida 1; recaptura `E0_V` contra el SKU;
    auditoría elevada con 17 filas y nivel por candidato; edición 120→150 con
    el snapshot del movimiento intacto; `422 IDENTITY_IMMUTABLE`; purga informe.
  - `variantes` (11): tres altas rápidas `BORRADOR`; merge 200 con tres
    variantes y referencias intactas; venta `409 SKU_NO_ACTIVO`; completar y
    promover a `ACTIVO`; venta liberada con stock 0.
  - `lotes` (9): `202` con 3 ítems; primer evento por SSE y estado final por
    `GET /lotes/:id` (respaldo de D12); `PARCIAL` 2 `OK` / 1 `IMAGEN_INVALIDA`;
    0 movimientos y 0 altas desde el lote; dos capturas ligadas.
  - `offline` (3): `201/201/201` y una sola captura; `201/200/200`, un solo
    movimiento y stock 1.
- **Demo live**: `npm run demo -- --semilla=stocky-f10` terminó
  `VEREDICTO: OK` con `altas=6/6`, `movimientos=9/9`, `capturas=6/6`
  (`E0_V`/`coincidencia_variante`) y limpieza de 12 objetos.
- Cada escenario dejó su reporte en `.data/f10-e2e-<escenario>.json` y la demo
  en `.data/f10-demo.json`; `.data/` está ignorado por git.
- Observación de operación: el log `lote: calidad o formato de imagen
  insuficiente` del worker es **esperado**, no un fallo: corresponde a la foto
  plana que el escenario usa para provocar `IMAGEN_INVALIDA`.
- La ventana de SSE se corta a los 45 s y cae a `GET /lotes/:id`: el latido
  mantiene el stream abierto aunque no haya progreso, y D12 declara ese GET
  como respaldo. El primer evento sí se recibió en la corrida live.
- `npm run verify:smoke` se ejecutó con `API_ORIGIN` al Worker de `dev` (el
  `.env` local lo apunta a `localhost:3000`): **7 comprobaciones en verde**,
  solo lectura, con `401 NO_AUTENTICADO` y `Cache-Control: no-store` en
  `/api/*`. El smoke de producción usa el mismo comando con el origen de
  producción.

## Convenciones que las siguientes fases deben respetar

- **SQL crudo parametrizado**; sin ORM ni query builder.
- **Autorización**: se declara en `SURFACE_RULES`, no en el handler.
- **Contratos**: los esquemas zod viven en `shared`; el frontend los consume para
  que un cambio rompa ambos typechecks.
- **Migraciones**: se edita la línea base solo si `01` cambia; `verify:full`
  comprueba las invariantes en una transacción revertida.
- **Temporales**: `.env*` y `.data/` no se versionan; no hay secretos en el
  cliente.
- **Gates**: `npm run verify:fast` (sin red) en cada cambio;
  `npm run verify:full` contra Neon `dev`; `verify:smoke` solo lectura.
- **Lotes**: cualquier flujo masivo debe seguir `[BULK-FLOW]` solo si la tarea lo
  pide literalmente; las reglas del repo lo exigen.

## Deuda técnica — tanda rápida (pagada el 2026-12-05)

Plan: [`plans/04-deuda-tanda-rapida.md`](../plans/04-deuda-tanda-rapida.md).

### Lo pagado

- **D1 fotos fantasma.** `CatalogRepository.fotosExistentes(ids)` en
  [`backend/src/repos/types.ts`](../backend/src/repos/types.ts), con una sola
  consulta en Pg (`WHERE id = ANY($1::uuid[])`) y filtro contra el mapa en el
  fake. `GET /autoguardados` descarta al leer los `foto_ids` que el barrido ya
  borró usando `depurarFotoIds`, en una sola consulta por lista; la fila
  guardada conserva sus ids, así que reabrir el alta no se corrompe. La prueba
  nueva vive en
  [`backend/src/__tests__/experience.test.ts`](../backend/src/__tests__/experience.test.ts).
- **D2 tipado de `Buffer`.** El chequeo estricto marcaba `TS2769` en
  [`backend/src/storage/live.ts`](../backend/src/storage/live.ts:139):
  `Buffer<ArrayBufferLike>` no es asignable a `BodyInit`. `send()` copia el
  cuerpo a un `Uint8Array` con buffer propio y la firma se calcula sobre los
  mismos bytes, sin casts. El script raíz `typecheck:strict` cubre el
  almacenamiento y `verify:full`, y ya forma parte de `verify:fast`.
- **D3 documentos.** Las tres frases que describían como pendiente algo ya
  ejecutado quedaron corregidas: la corrida de F5, el cableado de
  `depurarFotoIds` y el diagnóstico de `Buffer`.

### Evidencia del gate

- `npm run verify:fast`: typecheck en los tres workspaces, `typecheck:strict`
  con cero diagnósticos y **177 pruebas**.
- `verify:full` contra Neon `dev` el 2026-12-05: **32 comprobaciones en verde**;
  la tanda no toca la línea base ni el contrato de `00`.

### Qué sigue en las otras tandas

- **Producto:** ver la foto después de subirla con `R2_MODE=live`; hoy la URL
  firmada caduca y `GET /files/:token` no se monta.
- **Infraestructura:** métricas y rate limit en memoria, pool de pruebas de
  Windows, y `verify:full`/`verify:smoke` en producción después de migrar la
  rama Neon.
- **Build:** el builder de Angular no suma `shared` a su programa de tipos.
