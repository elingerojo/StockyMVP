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
| **F3** | **Siguiente, no iniciada** | `vision/app/main.py` sigue siendo el stub de F0: `/internal/embed` responde 501. El cliente HTTP con timeout/reintento ya existe |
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

## F3 — Visión real (siguiente)

Lo que ya está y **no** debe rehacerse:

- `backend/src/vision/types.ts`, `http.ts`, `fake.ts`, `factory.ts`: contrato
  `analyze`/`health`, timeout por intento, un reintento ante 502/503/504 o
  conexión cortada, y `health()` que distingue `reachable` de `ready`.
- `backend/src/routes/health.ts` publica `/health/vision` y `/health/model-pair`.
- `backend/src/__tests__/vision-http.test.ts` fija la política de reintentos.

Lo que falta:

- `vision/app/main.py` sigue en F0: `/internal/embed` responde **501**. Hay que
  implementar segmentación, embedding 768d normalizado L2, CIELAB, calidad
  (Laplaciano + brillo) y los backends `heuristic`/`dev`/`onnx`.
- `/ready` debe exponer el par de modelos para que `api` compare la fila activa
  de `modelos_vision` (hoy `/health/model-pair` solo comprueba que la fila exista
  y que `ready` sea verdadero).
- Empaquetado y descarga de pesos con checksum según `03 §7`.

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
