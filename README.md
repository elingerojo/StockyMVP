# StockyApp MVP

PWA de identificacion de inventario visual para una sola tienda. Los documentos
normativos viven en [`plans/`](plans/):

- [`plans/00-referencia.md`](plans/00-referencia.md) — producto, contrato y reglas
- [`plans/01-esquema-ddl.md`](plans/01-esquema-ddl.md) — esquema (unica fuente)
- [`plans/02-fases.md`](plans/02-fases.md) — fases y gates
- [`plans/03-operacion.md`](plans/03-operacion.md) — ambiente, variables y runbook

## Alcance de esta entrega (local-first)

Implementado y **verificado en local con `fake`** (gate `verify:fast`, sin red):

- **F0 (local)**: monorepo con los workspaces npm `shared`, `backend` y `frontend`,
  TypeScript estricto, `.env.example*`, `.gitignore`, scripts raiz, `GET /health`
  y el cascaron de la PWA en `:4200`. El servicio `vision` es Python 3.12 +
  FastAPI (no es workspace npm) y su fuente vive en `vision/`.
- **F1 (cerrada y verificada en `dev`)**: linea base SQL
  (`sql/migrations/001_baseline_v2.sql`), runner `migrate` idempotente sin tabla
  de seguimiento, repositorios (Postgres y fakes), autenticacion por
  invitacion/sesion de dispositivo/elevacion con `ADMIN_PIN`, allowlist unica de
  la superficie (`backend/src/auth/surface.ts`) y contrato `shared` consumido por
  backend y frontend. `npm run verify:full` verifica el esquema y las invariantes
  de F1 en Neon `dev` dentro de una transaccion revertida.
- **F2 (cerrada)**: `VisionClient` fake determinista (768d + CIELAB), motor de
  decision con la cascada de 10 pasos y parametros `version: 4`, `POST /capturas`,
  `drilldown`, `feedback`, `GET /capturas`, `POST /fotos` y `GET /files/:token` (fake).
  En la PWA, `frontend/src/app/` captura una foto, la comprime, llama a
  `POST /capturas` y muestra la pantalla de resultado conmutada por `salida`
  (`E0_V`, `E0_M`, `E1`, `CATEGORIAS`, `ALTA_MANUAL`), con el escape no bloqueante
  "Dejar pendiente de triage" en todas ellas. La tabla de presentacion vive en
  `shared/src/presentacion.ts` y se verifica en `verify:fast`.

**Diferido a las siguientes iteraciones** (requiere servicios remotos o fase posterior):
el servicio Python de vision real (F3), el alta y las fotos con R2 (F4), el stock
HTTP completo (F5), la cola offline/SSE/lotes (F6/F6.5), la purga (F7),
experiencia/administracion (F8), endurecimiento (F9) y e2e (F10).

## Requisitos

- Node **>= 24** (`engines.node`).
- No hace falta base de datos para `verify:fast`.

## Arranque local (thin local, todo fake)

```cmd
npm install
npm run dev
:: en otra terminal
curl http://localhost:3000/health
```

`npm run dev` levanta la API en `:3000` y la PWA en `:4200`, con proxy de `/api`,
`/health` y `/files` hacia la API. En modo local no hay `DATABASE_URL`,
`R2_MODE=fake` y `VISION_MODE=fake`.

## Gate rapido

```cmd
npm run verify:fast   :: typecheck + unitarias + contrato, sin red
```

## Scripts

| Script | Uso |
|---|---|
| `npm run dev` | API en `:3000` y PWA en `:4200` (fake si no hay `DATABASE_URL`) |
| `npm run typecheck` | TypeScript de todos los workspaces |
| `npm test` | Vitest (backend) |
| `npm run verify:fast` | typecheck + test |
| `npm run db:check` | preflight de Neon; solo imprime datos no secretos |
| `npm run migrate` | aplica la linea base; **requiere `DATABASE_URL`** |
| `npm run verify:full` | migra y valida el esquema y las invariantes de F1 en `dev`; falla rapido sin `DATABASE_URL` |
| `npm run verify:smoke` | salud de produccion, solo lectura; requiere `API_ORIGIN` |
| `npm run purge` / `npm run worker` | puntos de entrada (completos en fases posteriores) |
| `npm run e2e` | se ejecuta dentro de `dev` (fases posteriores) |

## Commits

```cmd
npm run verify:fast
git add -A
git commit -m "feat(f1): <cambio>"
git push
```

## Ver tambien

- [`docs/estado-implementacion.md`](docs/estado-implementacion.md) — que fases
  estan cerradas, que archivos las sostienen y que falta para la siguiente.
- [`docs/remote-setup.md`](docs/remote-setup.md) — como enchufar Neon `dev`,
  R2 `dev/`, Railway y Cloudflare, y por que cookies/CORS se validan en remoto.
