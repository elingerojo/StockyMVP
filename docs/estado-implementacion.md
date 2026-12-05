# Estado de implementación por fase

Documento de traspaso para las siguientes tareas de implementación. No sustituye
a [`plans/00-referencia.md`](../plans/00-referencia.md),
[`plans/01-esquema-ddl.md`](../plans/01-esquema-ddl.md),
[`plans/02-fases.md`](../plans/02-fases.md) ni
[`plans/03-operacion.md`](../plans/03-operacion.md): solo registra **qué ya
existe en el repositorio** para no deducirlo de nuevo.

Última actualización: **2026-12-05**.

## Resumen

| Fase | Estado | Evidencia principal |
|---|---|---|
| **F0** | Completa | Monorepo `shared`/`backend`/`frontend`, `vision/` Python aparte, scripts raíz, `GET /health`, PWA shell, aprovisionamiento `dev` y `verify:connectivity` |
| **F1** | **Completa y verificada** | Línea base aplicada dos veces en Neon `dev`; `verify:full` en verde el 2026-12-05; allowlist de superficie; auth completa; contrato compartido consumido por backend y frontend |
| **F2** | **Completa (local, `fake`)** | Visión `fake` determinista, motor de decisión v4, `POST /capturas`, drilldown, feedback, `GET /capturas`, `POST /fotos` y `GET /files/:token` fake; pantalla de resultado conmutada por `salida` en la PWA y tabla de presentación compartida con su test |
| **F3** | **Implementada en código; cierre de gate pendiente de `onnx` en `dev`** | Visión real con backends `heuristic`/`dev`/`onnx`, contrato `/internal/embed`, calidad y CIELAB, par de modelos en `/ready`, guard de alineación en `api`, `latencia_ms` + `GET /metrics/latencies`, `verify:full` con contrato de visión y `npm run vision:shift` |
| **F4–F10** | Pendientes | Ver [`plans/02-fases.md`](../plans/02-fases.md) |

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

### Pendiente para cerrar el gate de F3

1. Desplegar `vision` de `dev` con `VISION_SEGMENTATION_BACKEND=onnx`,
   `VISION_EMBEDDING_BACKEND=onnx`, `SEG_FILE`/`EMBED_FILE` y sus `*_SHA256`.
2. Verificar `/ready` en 200 y `GET /health/model-pair` en 200 desde `api`.
3. Correr `npm run verify:full` contra Neon `dev`: debe mostrar
   `vision backends onnx` y `vision par vs db` en verde.
4. `npm run verify:connectivity` debe pasar de `not_ready` a `estado=ok`.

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
