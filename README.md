# StockyApp MVP

PWA móvil de identificación de inventario visual para **una sola tienda**. El
operador fotografía una pieza y la app responde con una de cinco salidas
(`E0_V`, `E0_M`, `E1`, `CATEGORIAS`, `ALTA_MANUAL`); la persona confirma y el
stock se escribe como un libro de movimientos.

Los documentos normativos viven en [`plans/`](plans/):

| Documento | Contenido |
|---|---|
| [`plans/00-referencia.md`](plans/00-referencia.md) | producto, contrato, invariantes y glosario |
| [`plans/01-esquema-ddl.md`](plans/01-esquema-ddl.md) | esquema SQL (única fuente) |
| [`plans/02-fases.md`](plans/02-fases.md) | fases, gates y criterios de aceptación |
| [`plans/03-operacion.md`](plans/03-operacion.md) | ambientes, variables, runbook y trazabilidad |

## Arquitectura en una vista

```text
PWA Angular 22 ──/api──► Cloudflare Worker ──► API Express 5 ──► Neon Postgres (pgvector)
      │                        │                     │
      │                        └── SSE ─────────────┤
      └── IndexedDB (Bandeja y cola offline)        ├──► R2 (tmp/ y catalogo/)
                                                    └──► vision FastAPI (ONNX)
Worker de lotes ── SKIP LOCKED ──► Postgres ◄── pg_notify ── SSE
```

Servicios: `web` (Worker de assets + proxy), `api` (Railway), `worker` (Railway,
misma imagen), `vision` (Railway CPU), `db` (Neon Postgres) y `objects` (R2).

## Requisitos

- **Node >= 24** (`engines.node`). TypeScript se ejecuta con *type stripping* y
  `tsx`.
- **Python 3.12** solo si se levanta el servicio `vision` real.
- Para los gates remotos: `DATABASE_URL` de la rama Neon `dev`, credenciales R2
  bajo el prefijo `dev/` y el Worker de Cloudflare de `dev`.
- No hace falta base de datos para `verify:fast`.

## Arranque local desde cero (todo `fake`)

```cmd
git clone <repo privado>
cd StockyMVP
npm install
npm run dev
:: en otra terminal
curl http://localhost:3000/health
```

`npm run dev` levanta la API en `:3000` y la PWA en `:4200`, con proxy de
`/api`, `/health` y `/files` hacia la API. Sin `DATABASE_URL` corre en modo
delgado: `R2_MODE=fake`, `VISION_MODE=fake` y almacenes en memoria.

El servicio de visión real es opcional en local:

```cmd
python -m venv vision/.venv
vision\.venv\Scripts\pip install -r vision\requirements.txt
npm run vision:dev        :: uvicorn en :8000
:: y en otra terminal
npm run vision:test
```

## Configuración

Los ejemplos por servicio están versionados:

| Archivo | Uso |
|---|---|
| [`.env.example`](.env.example) | variables comunes y de la raíz |
| [`.env.example.api`](.env.example.api) | API y worker |
| [`.env.example.frontend`](.env.example.frontend) | build de la PWA |
| [`.env.example.vision`](.env.example.vision) | servicio `vision` |

Copiar a `.env*` locales. **Ningún `.env*` ni `.data/` se versiona** y ningún
secreto vive en el navegador: la sesión es una cookie `HttpOnly` y
`ADMIN_PIN` solo se usa para elevar o para enrolar el primer aparato.

Variables que cambian comportamiento y que conviene conocer:

| Variable | Default | Efecto |
|---|---|---|
| `LOTE_MAX_ITEMS` | `5` | tope de la Bandeja y del lote |
| `CAPTURA_RETENCION_DIAS` | `30` | retención del pixel de una captura |
| `LOTE_RETENCION_DIAS` | `30` | purga de lotes cerrados |
| `WORKER_CONCURRENCY` | `1` | ítems de lote en paralelo (1–2) |
| `WORKER_LEASE_SEG` | `60` | lease de un ítem `PROCESANDO` |
| `SSE_HEARTBEAT_MS` | `15000` | latido del stream de progreso |
| `RATE_LIMIT_MAX` / `RATE_LIMIT_WINDOW_MS` | `120` / `60000` | rate limit por IP |
| `SENTRY_DSN` | vacío | sin DSN no se inicializa Sentry |

La matriz completa está en [`plans/03-operacion.md`](plans/03-operacion.md).

## Gates

| Gate | Dónde | Comando | Qué exige |
|---|---|---|---|
| `verify:fast` | local | `npm run verify:fast` | typecheck de los tres workspaces + 176 pruebas, sin red |
| `verify:full` | local → `dev` | `npm run verify:full` | línea base idempotente e invariantes en Neon `dev`, visión real y R2 `dev/`; falla rápido sin credenciales |
| `verify:smoke` | producción | `npm run verify:smoke` | salud y lecturas, **solo lectura** |

```cmd
npm run verify:fast
npm run verify:full
set API_ORIGIN=https://<api-de-produccion>
npm run verify:smoke
```

`verify:full` corre sus pruebas de restricciones en una transacción que siempre
termina en `ROLLBACK`: no deja datos de prueba en `dev`. `verify:smoke` no
migra, no crea altas, no registra movimientos y no purga.

## Pruebas de navegador y e2e

```cmd
npm run e2e            :: Playwright local: shell offline + Bandeja (API mockeado)
npm run e2e:dev        :: Playwright contra dev: captura sin red, recarga y reconexión
npm run e2e:dev:completo
```

`e2e:dev:completo` ejecuta los escenarios de cierre de F10 contra el Worker de
`dev` (Neon `dev`, R2 `dev/` y vision real). Cada escenario enrola su propio
aparato y eleva esa sesión. Con `R2_MODE=live` limpia solo lo que creó; sin
credenciales R2 locales conserva las filas para no dejar objetos huérfanos en
`catalogo/`:

```cmd
npm run e2e:dev:completo
npm run e2e:dev:completo -- --escenario=definitivo --escenario=variantes
npm run e2e:dev:completo -- --escenario=lotes --escenario=offline
```

| Escenario | Qué verifica |
|---|---|
| `definitivo` | cold start (base vacía), alta con dos fotos, entrada, venta rechazada, venta válida, recaptura, auditoría, edición con snapshot y purga informe |
| `variantes` | tres altas rápidas `BORRADOR`, merge a un padre con tres variantes y referencias intactas, venta en borrador rechazada y liberada al promover |
| `lotes` | tres fotos, una rechazada por calidad, `202`, suscripción SSE con `GET /lotes/:id` de respaldo y lote `PARCIAL` 2 `OK` / 1 `ERROR`, sin movimientos |
| `offline` | tres reintentos con el mismo `client_*_id` dejan una sola fila por tabla |

La parte de navegador del criterio offline (sin red, recarga, reconexión) la
cubre [`e2e/offline-dev.spec.ts`](e2e/offline-dev.spec.ts) con
`npm run e2e:dev`; ese comando crea y revoca su propia invitación.

### Demo reproducible

```cmd
npm run demo
npm run demo -- --semilla=stocky-f10
npm run demo -- --semilla=stocky-f10 --conservar
```

La demo usa [`shared/src/demo.ts`](shared/src/demo.ts): la misma semilla produce
el mismo catálogo (nombres, códigos, colores, precios y cantidades). Da de alta
el catálogo con dos fotos por variante, aplica su libro inicial, recaptura cada
pieza y termina con `VEREDICTO: OK` o `VEREDICTO: FALLA`. Limpia sus datos cuando
hay `R2_MODE=live`; sin esas credenciales conserva el catálogo para no dejar
objetos huérfanos, igual que con `--conservar`.

## Puesta en marcha de `dev`

El detalle está en [`docs/remote-setup.md`](docs/remote-setup.md) y en
[`plans/03-operacion.md`](plans/03-operacion.md) §5–§8. Resumen:

1. Crear la rama Neon `dev` y copiar su `DATABASE_URL` al `.env` local.
2. `npm run db:check` y `npm run migrate`.
3. Desplegar `api`, `worker` y `vision` en Railway desde `main` (o desde la rama
   de `dev`), con las variables de `.env.example.api` y `.env.example.vision`.
4. Crear el Worker de Cloudflare que sirve `frontend/dist/browser` y hace proxy
   de `/api` con `API_ORIGIN` al `api` de `dev`.
5. `npm run verify:connectivity -- --origin https://<api-de-dev>`.
6. `npm run verify:full` y, para el cierre, `npm run e2e:dev:completo`.

En F0 el `worker` solo arranca, informa y sale con 0; el consumo real con
`SKIP LOCKED` vive en `npm run worker` (F6.5). La regla de borde `Bypass` de
`/api/*` solo aplica con dominio propio en una zona; con `*.workers.dev` la
protección es el `Cache-Control: no-store` del API.

## Operación

```cmd
npm run worker                    :: consumidor de lotes (proceso aparte)
npm run purge                     :: barrido de ciclo de vida, lotes y tmp/
npm run purge -- --informe        :: informe sin escribir
npm run migrate                   :: línea base idempotente (requiere DATABASE_URL)
npm run vision:shift              :: informe de solo lectura de s1/gap/delta_e
```

## Mapa de fases

| Fase | Estado | Evidencia principal |
|---|---|---|
| F0 | Completa | monorepo, `GET /health`, aprovisionamiento `dev` y `verify:connectivity` |
| F1 | Completa y verificada en `dev` | línea base, auth por invitación/sesión/elevación, allowlist de superficie |
| F2 | Completa | visión simulada, decisión v4, capturas, drilldown, feedback, pantalla por `salida` |
| F3 | Completa y verificada en `dev` | visión ONNX, `/ready`, `/health/model-pair`, `vision:shift` |
| F4 | Completa | fotos con estanterías `tmp/`/`catalogo/`, alta transaccional, `faltantes`, medoid |
| F5 | Completa | libro de stock derivado, ficha, edición ligera, archivar/reactivar/merge |
| F6 | Completa | Service Worker, cola IndexedDB, Bandeja con tope y descarte explícito |
| F6.5 | Completa | `POST /lotes` 202, worker `SKIP LOCKED`, SSE con `pg_notify`, cola de revisión |
| F7 | Completa y verificada en `dev` | auditoría, pendientes de triage, purga, métricas de latencia |
| F8 | Completa | niveles de experiencia, promoción P1, `/admin`, `autoguardados` |
| F9 | Completa | `code` + `request_id`, CORS/rate limit, Sentry con scrub, aviso de privacidad |
| F10 | Completa y verificada en `dev` | e2e definitivo, variantes, lotes y offline (35 comprobaciones en verde); demo `VEREDICTO: OK`; README de arranque |

El detalle de archivos y del gate de cada fase está en
[`docs/estado-implementacion.md`](docs/estado-implementacion.md).

## Convenciones del repositorio

- **SQL crudo parametrizado**; sin ORM ni query builder.
- **La autorización se declara en `SURFACE_RULES`**
  ([`backend/src/auth/surface.ts`](backend/src/auth/surface.ts)), no en el
  handler; una ruta nueva sin regla responde `404`.
- **Contratos zod en `shared`**, consumidos por backend y frontend para que un
  cambio rompa ambos typechecks.
- **Migraciones**: se edita `sql/migrations/001_baseline_v2.sql` solo si cambia
  `plans/01-esquema-ddl.md`; `verify:full` comprueba las invariantes.
- **Secretos solo en el backend**; el navegador nunca recibe un token.
- **Gate mínimo antes de commitear**: `npm run verify:fast`.

## Problemas comunes

| Síntoma | Causa y salida |
|---|---|
| `verify:full` aborta | falta `DATABASE_URL` de Neon `dev`; el mensaje lo dice |
| `/health/vision` responde 503 | `vision` aún carga pesos; `/ready` es la fuente |
| El e2e de `dev` se salta | faltan `E2E_ORIGIN` y `E2E_TOKEN`; usar `npm run e2e:dev` |
| Playwright no encuentra Chromium | `npx playwright install chromium` |
| Windows cierra un worker de Vitest | la suite usa un solo thread a propósito ([`backend/vitest.config.ts`](backend/vitest.config.ts)) |

## Ver también

- [`docs/estado-implementacion.md`](docs/estado-implementacion.md) — qué está
  cerrado, qué archivos lo sostienen y qué falta.
- [`docs/remote-setup.md`](docs/remote-setup.md) — cómo enchufar Neon `dev`, R2
  `dev/`, Railway y Cloudflare.
