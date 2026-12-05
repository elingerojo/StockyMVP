# Puesta en marcha remota (dev)

Este documento cubre lo que **no** se puede ejecutar en el ambiente local
delgado y como habilitarlo. La fuente normativa es
[`plans/03-operacion.md`](../plans/03-operacion.md).

## 1. Que corre local y que corre remoto

| Componente | Local (fake) | Remoto (`dev`) |
|---|---|---|
| `api` | si (fake repos) | si |
| `db` (Neon) | no (sin `DATABASE_URL`) | si |
| `vision` | fake deterministico | servicio FastAPI real |
| R2 | `fake` (mapa en memoria) | `dev/` |
| Cookies `__Host-sesion` | solo header en pruebas | navegador real sobre HTTPS |
| CORS | allowlist exacta local (puertos distintos) | mismo origen via Worker |
| SSE / lotes | no | si |

Regla del plan: `verify:fast` no usa red; `verify:full` exige `dev`.

Por que cookies y CORS son remotos: `__Host-sesion` obliga a `Secure`, `Path=/`
y prohibe `Domain`, asi que un navegador solo persiste la cookie sobre HTTPS en
`dev`/produccion. En local el frontend y `api` usan puertos distintos, por eso
el API acepta una allowlist exacta con credenciales (`CORS_ORIGIN`).

## 2. Neon `dev` (siguiente paso inmediato)

Forma recomendada para no exponer el secreto: crea un `.env` en la raiz con una
sola linea. El `.env` esta git-ignored y los scripts lo cargan con
`process.loadEnvFile()`, sin imprimir la cadena.

```dotenv
DATABASE_URL=postgresql://usuario:clave@ep-xxxx.neon.tech/neondb?sslmode=require
```

Nunca pegues la cadena en el chat; basta con que el archivo exista. Pasos:

1. Preflight de solo lectura (imprime nombre de base, tablas y extensiones, nunca la URL):

```cmd
npm run db:check
```

2. Aplica la linea base (idempotente: reejecutar no falla ni duplica):

```cmd
npm run migrate
```

3. Gate contra `dev`:

```cmd
npm run verify:full
```

Los errores se redactan (`redactSecrets`) para que una URL de conexion no
aparezca en la salida. `verify:full` falla rapido si falta `DATABASE_URL`. Con la base aplicada,
`build.ts` cambia automaticamente a los repositorios Postgres y a
`PgSessionStore`; no hay otro interruptor.

## 3. R2 `dev/`

- Bucket privado; objetos bajo `dev/tmp/` y `dev/catalogo/`.
- Variables: `R2_MODE=live`, `R2_PREFIX=dev/`, `R2_BUCKET`, `R2_ENDPOINT`,
  `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`.
- `GET /files/:token` **no se monta** con `R2_MODE=live` (responde 404).

## 4. Railway

- `api`: 1 instancia, mantiene el listener de `pg_notify`.
- `worker`: proceso aparte, misma imagen, `npm run worker`, `WORKER_CONCURRENCY=1`.
- `vision`: CPU ~4 GB, modelos cargados una vez en `lifespan`; `/ready` en 503
  hasta cargar.

Variables por servicio en [`plans/03-operacion.md`](../plans/03-operacion.md) §5.

### 4.1 Configuracion de build y arranque (Railpack)

El repo se ejecuta con `tsx` sobre TypeScript: **no** hay `dist/` ni salida de
`tsc` (`noEmit: true`). La deteccion automatica de Railpack no lo sabe y genera
una build/arranque invalidos (`npm run build -w ...`, `node backend/dist/index.js`).
Por eso el repo fija los comandos con config-as-code:

- `railway.json` (servicio `api`):
  - build: `npm run build`
  - start: `npm start` (`tsx src/server.ts`)
  - healthcheck: `GET /health`
- `railway.worker.json` (servicio `worker`, se elige en Settings > Config-as-code):
  - build: `npm run build`
  - start: `npm run worker` (`tsx src/worker.ts`)

Notas:

- `tsx` y `typescript` viven en `dependencies`: Railway instala con
  `NODE_ENV=production`, que omite `devDependencies`, y ambos se usan en runtime.
- `npm run build` usa `--workspaces --if-present`; cada workspace declara su
  propio `build` con `tsc --noEmit`.
- El `build` del backend ademas genera `backend/dist/index.js` y
  `backend/dist/worker.js` (`scripts/make-dist.mjs`): lanzadores de 3 lineas que
  registran el loader de `tsx` e importan el `.ts` real. Asi el comando de
  arranque `node backend/dist/index.js` que Railway/Railpack detecta (o que este
  fijado en el servicio) funciona sin compilar a JS. `dist/` esta git-ignored: se
  produce en cada build.
- El Start Command configurado en el dashboard del servicio **tiene prioridad**
  sobre `railway.json`; ambos caminos funcionan (`node backend/dist/index.js` o
  `npm start`). Para el worker: `node backend/dist/worker.js` o `npm run worker`.
- Si se despliega desde otra rama/repo, estos archivos deben estar en ese
  commit; si no, Railway vuelve a la deteccion automatica.

## 5. Cloudflare Worker

- Sirve el build de `frontend` como assets.
- `API_ORIGIN` apunta al `api` de `dev`.
- Proxy de `/api/*` con pass-through de `text/event-stream` (no bufferizar).
- Regla de borde: cache `Bypass` para `/api/*` con "bypass cache on cookie".
- No reescribe `Set-Cookie` ni cabeceras de autenticacion.

## 6. GitHub y despliegue

- Repo privado, rama `main`; `dev` despliega al hacer push, produccion a mano.
- Flujo de trabajo acordado:
  1. programar una fase/funcionalidad;
  2. `npm run migrate` contra Neon `dev`;
  3. `npm run verify:fast` hasta verde (fake);
  4. commit + push;
  5. despliegue automatico a Cloudflare y Railway;
  6. pruebas de aceptacion;
  7. retroalimentacion y siguiente incremento.

## 7. Estado actual

`GitHub`, `Railway`, `Cloudflare` y el frontend **no** estan configurados aun, por
lo que F0 no cumple sus criterios 6–7 (aprovisionamiento y `git remote`). Esos
criterios se cierran cuando existan esos servicios; nada de lo anterior bloquea
`verify:fast`.

## 8. Handoff sugerido

1. Entrega de `DATABASE_URL` de Neon `dev` → `npm run migrate` + `npm run verify:full`.
2. Crear repo privado GitHub y subir `main`.
3. Aprovisionar Railway (`api`, `worker`, `vision`) y Cloudflare.
4. Continuar con F3 (vision real) y F4 (alta, fotos, R2).
