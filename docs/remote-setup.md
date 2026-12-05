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

## 2. Neon: rama `dev` migrada, rama de produccion pendiente

Estado: la rama `dev` **ya tiene las tablas**, con la linea base aplicada. La rama
de produccion sigue **sin migrar** y se migra cuando convenga, siempre **antes**
de su primer despliegue: desplegar `api` de produccion contra una base virgen
responde `503` en `/health/db` y falla en el primer uso real. La linea base es
idempotente, asi que migrar produccion es el mismo `npm run migrate` con su
`DATABASE_URL`.

Los pasos de abajo quedan como referencia para una rama nueva (la de produccion o
un clon local).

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

Proyecto `outstanding-rebirth`. Un solo entorno: **`dev`**.

| Entorno | Base | Despliegue | Dominio del API |
|---|---|---|---|
| `dev` | Neon `dev`, R2 `dev/` | al hacer push (D35) | `stockybackend-dev.up.railway.app` |

El entorno `production` de la PoC se **elimino**: apuntaba a Neon `dev`,
arrastraba auto-deploy en cada push y ya nada dependia de el. Railway no permite
renombrar entornos, asi que `dev` se creo con
`railway environment new dev --duplicate production` (copia servicios y
variables) y el viejo se borro con `railway environment delete production`.
La produccion real se crea en PE14, con Neon y R2 de produccion.

Los servicios se llaman `@stocky/backend`, `@stocky/vision` y `@stocky/worker`;
el plan los llama `api`, `vision` y `worker`. El primero y el tercero coinciden
con su rol en el repo; el segundo es el servicio **Python** y solo comparte la
forma del nombre, no es un paquete npm:

| Servicio | Rol | Red privada |
|---|---|---|
| `@stocky/backend` | API HTTP + listener de `pg_notify` de SSE, 1 réplica | `stockyapi.railway.internal` |
| `@stocky/vision` | FastAPI de inferencia, puerto 8000, puede dormir | `stockyvision.railway.internal` |
| `@stocky/worker` | consumidor de la cola de lotes, misma imagen que la API | `stockyworker.railway.internal` |

`@stocky/worker` se provisionó en F0 con `node backend/dist/worker.js`, que es el
equivalente desplegable de `npm run worker` (`backend/scripts/make-dist.mjs`
genera ese lanzador). **Hoy el proceso arranca, valida config y sale con código
0**: el consumo `SKIP LOCKED` llega en F6.5, y con `restartPolicyType:
ON_FAILURE` un exit 0 no se reinicia, así que no cuesta nada mientras no tenga
trabajo. El log del primer despliegue lo confirma:

```
worker: base detectada; el consumo de lotes llega en F6.5.
Stopping VM for replica 1
```

No copia variables: las **referencia** a las del backend desde
[`railway.ts`](../.railway/railway.ts) (`backend.env.DATABASE_URL`), de modo que
el secreto vive en un solo sitio y el worker sigue cualquier cambio. La
referencia es lo que produce esa línea: sin ella el worker diría `modo fake, sin
base`, así que el log es también la prueba de que `DATABASE_URL` resolvió.

Variables por servicio en [`plans/03-operacion.md`](../plans/03-operacion.md) §5.

### 4.1 Configuracion de build y arranque (Infrastructure as Code)

El repo se ejecuta con `tsx` sobre TypeScript: **no** hay `dist/` compilado
(`noEmit: true`). La deteccion automatica de Railpack no lo sabe y genera una
build/arranque invalidos. Por eso los comandos se fijan en
[`.railway/railway.ts`](../.railway/railway.ts) (Infrastructure as Code), que
sustituye a `railway.json` / `railway.worker.json` (Config as Code,
**deprecado**; corte duro 2027-01-01). Ambos archivos ya **no existen** en el
repo, y el panel Config-as-code de cada servicio queda **sin ruta**.

Estado declarado hoy:

- `@stocky/backend`
  - build: `npm run build -w @stocky/shared && npm run build -w @stocky/backend`
  - start: `node backend/dist/index.js` (lanzador de `tsx`, ver `make-dist.mjs`)
  - healthcheck: `GET /health` (120 s) · restart `ON_FAILURE` x10 · `sfo` x1
  - `watchPatterns: ["/backend/**"]`
- `@stocky/vision`
  - build: `RAILPACK` sin `buildCommand` · `watchPatterns: ["/vision/**"]`
  - `rootDirectory: vision` · `sleepApplication: true` · `sfo` x1

Reglas que cuestan caro si se ignoran (ambas ya se comprobaron en este repo):

1. **El grafo es autoritativo para todo el entorno.** Un servicio que exista en
   Railway y no este declarado se planifica para **borrado**. Declarar solo
   `@stocky/backend` produjo `- Delete service @stocky/vision`: no apliques un
   plan con destroys que no esperas.
2. **El nombre debe coincidir exactamente** con el servicio de Railway. Usar
   `api` o `worker` crea servicios nuevos vacios en vez de adoptar los
   existentes.

Como se aplica. Railway **no** lee `.railway/` al desplegar: el diff y el apply
los ejecuta la CLI desde el directorio enlazado.

```cmd
npm install -g @railway/cli   rem >= 5.42.1
railway login
railway link -p outstanding-rebirth -e production
npm run iac:plan              rem diff contra el entorno enlazado
npm run iac:apply             rem aplica (--yes omite confirmaciones)
```

Notas:

- Los scripts `iac:*` pasan por [`scripts/railway-iac.mjs`](../scripts/railway-iac.mjs).
  Es necesario en Windows: `railway/iac` valida la version con
  `execFileSync(process.env._ || "railway", ["--version"])`, y ahi `_` no existe
  y el shim es `.cmd`, que `execFileSync` no puede lanzar. El wrapper apunta `_`
  al `railway.exe` real y evita el falso error "requires Railway CLI 5.42.1".
- `.railway/railway.ts` importa `railway/iac`, por eso `railway` esta en
  `devDependencies`: solo se necesita para `plan`/`apply`, nunca en runtime.
  `npm run iac:typecheck` lo valida contra los tipos del SDK.
- Un servicio **no puede** estar gobernado a la vez por `railway.json` /
  `railway.toml` y por IaC. Settings > Config-as-code debe quedar **sin ruta**
  (el panel muestra "Add File Path"): no agregues ninguna. Desde 2026-08-28 un
  servicio que nunca uso Config as Code ya no puede optar por ella.
- Las variables siguen gestionandose en el dashboard (§5): estan declaradas con
  `preserve()`, que conserva el valor que Railway ya tiene sin exponerlo en el
  archivo. Un plan no las muestra como cambios.
- `tsx` y `typescript` viven en `dependencies`: Railway instala con
  `NODE_ENV=production`, que omite `devDependencies`, y ambos se usan en runtime.
- El `build` del backend genera `backend/dist/index.js` y
  `backend/dist/worker.js` (`scripts/make-dist.mjs`). `dist/` esta git-ignored.
- Los campos Build Command / Start Command del dashboard son **salida** de
  `iac:apply`, no entrada: reaparecen solo al aplicar, y cualquier edicion manual
  se revierte en el siguiente apply. Cambiar build/start se hace en el archivo y
  se aplica, no en el dashboard.
- Los cambios *staged* del dashboard (pendientes de commit) conviven con IaC y
  pueden revertirla al confirmarse. Antes de aplicar, o despues de hacerlo,
  revisa que no quede un patch pendiente que borre build/start.
### 4.2 vision: dormir sin acceso publico

`sleepApplication: true` ya esta en [`railway.ts`](../.railway/railway.ts) y el
servicio **ya duerme**: en las metricas de la ultima hora, `MEMORY_USAGE_GB`
cae a `0.0000` entre muestras, es decir el contenedor se detiene cuando no hay
trafico y arranca al llegar una peticion. Lo que lo mantiene dormido es no tener
cron, no tener volumen y no sostener conexiones abiertas (vision no publica SSE).

"Headless" no es un ajuste de Railway: es dejar el servicio **sin dominio
publico**, y eso es retirar el dominio generado de §4.1.

El punto que quedaba abierto —si una peticion por la red privada
(`http://stockyvision.railway.internal:8000`) despierta un contenedor dormido—
quedo validado en `dev` con la sonda de §4.3: la primera corrida no obtuvo
respuesta y la segunda si, con el mismo servicio que en las metricas marcaba
`MEMORY_USAGE_GB = 0.0000`. La peticion lo despierta, y por eso el veredicto de
`vision` se reintenta en vez de darse por perdido al primer intento.

El cliente real ya aplica la misma idea: `HttpVisionClient.analyze()` usa un
timeout por intento (`VISION_TIMEOUT_MS`, 30 s por defecto) y reintenta **una
sola vez**, y solo cuando el fallo puede ser transitorio: 502, 503, 504 o
conexion cortada. Un 403 de acceso publico o el 501 de `EMBED_NO_IMPLEMENTADO`
son deterministas y fallan al primer intento con `VISION_NO_DISPONIBLE` (503),
que ya figura como reintentable en `LOTE_ITEM_ERROR_CODES`. El primer analisis
tras el reposo sigue pagando el arranque en frio, pero ahora tiene techo: nunca
queda colgado hasta el limite de undici, que era el comportamiento anterior.

- El dominio publico de `@stocky/vision` **no** se puede retirar por IaC: se
  verifico con `iac:plan` que ni `domains: []` ni
  `serviceDomains: { "<dominio>": null }` planean un solo cambio, porque los
  dominios generados quedan fuera del archivo de autoría. Se retira a mano, una
  sola vez, con `railway domain delete <dominio> --service @stocky/vision -e dev
  --yes`; hoy `@stocky/vision` en `dev` **no tiene** dominio generado. La guarda
  sigue en el repo como defensa en profundidad: si algun dia aparece
  `RAILWAY_PUBLIC_DOMAIN`, el servicio responde `403 ACCESO_PUBLICO_NO_PERMITIDO`
  en `/internal/embed` y nunca pasa a `ready`, que es la regla de
  `00-referencia.md` §3.

### 4.3 Comprobar conectividad

`npm run verify:connectivity -- --origin https://stockybackend-dev.up.railway.app`
(sin `--origin` toma `API_ORIGIN`). Solo lectura: no escribe, no migra y no purga.

| Sonda | Que prueba |
| --- | --- |
| `GET /health` | que `api` responde y con que revision |
| `GET /health/db` | un `SELECT 1` real contra la rama Neon de `dev` |
| `GET /health/vision` | que el enlace privado llega a `vision` |

`vision` no tiene dominio publico, asi que su unica ruta es `/health/vision` del
backend, que es quien cruza la red privada. El veredicto se apoya en el campo
`reachable`, no en el codigo HTTP: `vision` responde 503 en `/ready` mientras no
haya pesos cargados y eso se informa como `not_ready`, no como fallo de enlace.
Se reintenta hasta tres veces, con 20 s por intento, porque el contenedor duerme y
tarda en despertar; en la primera corrida contra `dev` hizo falta el segundo
intento. Salida esperada en F0:

```
OK   api                200 revision=<sha>
OK   db (Neon)          200 estado=ok
OK   vision (privada)   enlace=ok estado=not_ready (esperado hasta F3: sin pesos)
```

### 4.4 Sentry (F9)

Un solo proyecto (`stocky-mvp`) y un solo DSN para `api`, `worker`, `vision` y
la PWA; el tag `service` distingue el origen. Sin `SENTRY_DSN` los cuatro
reporteros quedan apagados y no abren conexiones.

| Servicio | Variables |
| --- | --- |
| `@stocky/backend` | `SENTRY_DSN`, `SENTRY_ENVIRONMENT=dev`, `SENTRY_SERVICE=api` |
| `@stocky/worker` | mismas variables; el codigo cambia el tag a `worker` |
| `@stocky/vision` | mismo DSN y ambiente; el tag por defecto es `vision` |
| Cloudflare (PWA) | DSN en `<meta name="sentry-dsn">` de `frontend/src/index.html`; `sentry-environment=dev` en el repo y `local` cuando el hostname es localhost |

`SENTRY_DSN` es una clave **pública de escritura**, no un secreto de lectura:
puede vivir en el HTML de la PWA. El DSN real no se versiona en `.env*`.
La verificación local de F9 deja un error real en Sentry con `request_id`,
`service` y `environment`; una prueba de transporte sin esos tags no cuenta.

Verificación en `dev` (2026-12-05): un error real lanzado por la API a través del
Worker llegó como issue de Sentry con `environment=dev`, `service=api`,
`request_id` y `release`; la sonda temporal se retiró después. En la PWA, un
`ErrorEvent` y un `unhandledrejection` de la consola del navegador llegaron con
`environment=dev` y `service=web`. El reporter del navegador autentica por query
string y envía `text/plain;charset=UTF-8` para no disparar el preflight CORS que
`x-sentry-auth` provocaba.

## 5. Cloudflare Worker

Configuracion: [`wrangler.jsonc`](../wrangler.jsonc) y
[`cloudflare/src/worker.ts`](../cloudflare/src/worker.ts). El despliegue lo hace
**GitHub Actions**, nunca una maquina local: ver §5.1.

- Assets: el build del frontend (`frontend/dist/browser`) con
  `not_found_handling: single-page-application`.
- `run_worker_first` solo para `/api*`, `/health*` y `/files*`: el resto se sirve
  como asset sin ejecutar codigo.
- Proxy del API con pass-through del cuerpo: la respuesta se devuelve tal cual,
  asi `text/event-stream` llega vivo.
- No reescribe `Set-Cookie` ni cabeceras de autenticacion.
- `API_ORIGIN` es una var del Worker (hoy el `api` de produccion; cuando exista
  `dev` se pasa con `wrangler deploy --env dev` desde el flujo de CI).
- URL actual: <https://stocky.elingerojo.workers.dev>

```cmd
npm run cf:typecheck   rem valida el Worker contra los tipos
npm run cf:dev         rem preview local con wrangler; no publica
```

`cf:deploy` se elimino a proposito: publicar desde una maquina rompe el unico
punto de verdad. El equivalente remoto es un push a `main`.

### 5.1 Despliegue desde GitHub

El Worker se despliega con **Workers Builds**: el repositorio de GitHub esta
conectado al Worker `stocky` en Cloudflare y la configuracion de despliegue sale
de [`wrangler.jsonc`](../wrangler.jsonc). Un push a `main` construye y publica.

No hay `wrangler deploy` en una laptop ni un flujo de GitHub Actions: existio uno
y se elimino para que no hubiera dos pipelines escribiendo el mismo Worker.

Ajustes que la build de Cloudflare necesita (Settings del Worker > Build):

| Ajuste | Valor | Por que |
|---|---|---|
| Root directory | `/` | `wrangler.jsonc` vive en la raiz |
| Build command | `npm run build` | construye `frontend/dist/browser`, que es la carpeta de assets |
| Deploy command | `npx wrangler deploy` | por defecto |
| Node version | `24` | `engines.node >= 24` y Angular 22 |

Simetria con el backend: Railway construye desde GitHub con su integracion
nativa y su configuracion vive en `.railway/railway.ts`. Ningun servicio se
despliega desde una laptop.

Verificado contra el despliegue: `/` 200 `text/html`, un asset con hash 200
`text/javascript`, `/admin` 200 `text/html` (fallback de SPA) y `/health`
devuelve el cuerpo del API de Railway.

La regla de borde cache `Bypass` para `/api/*` con "bypass cache on cookie" es
configuracion de zona (Cache Rules), y en `*.workers.dev` no hay zona: no es un
pendiente de F0, se movio a **F9** junto al resto del endurecimiento del borde.
La proteccion equivalente ya esta en el repo: [`auth/middleware.ts`](../backend/src/auth/middleware.ts:26)
responde `Cache-Control: no-store`, y se comprobo en vivo (`curl -D -` contra
`/health` devuelve ese encabezado).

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

F0 esta **cerrado**: sus siete criterios de aceptacion estan en verde.

| Pieza | Estado |
|---|---|
| GitHub | repo privado, rama `main`; un push despliega `dev` |
| Railway | entorno unico `dev` con `@stocky/backend`, `@stocky/vision` y `@stocky/worker`; IaC aplicado e idempotente |
| Cloudflare | Worker en `stocky.elingerojo.workers.dev` (D36), desplegado por Workers Builds desde GitHub |
| Neon `dev` | linea base aplicada: las tablas existen |
| Neon produccion | **sin migrar**; se migra antes de su primer despliegue |

Que `dev` tiene esquema no es una suposicion: `GET /health/model-pair` responde
`misaligned`, y eso solo ocurre si la consulta a `modelos_vision` corrio, o sea si
la tabla existe. Una base virgen devolveria `error`, no `misaligned`.

## 8. Siguiente paso: F1

F1 empieza comprobando que el esquema aplicado **es** el de
[`01-esquema-ddl.md`](../plans/01-esquema-ddl.md) y no meramente "unas tablas":
`npm run db:check` para ver nombres y extensiones, `npm run migrate` (idempotente,
no duplica) y `npm run verify:full` como gate. Tener tablas de una etapa anterior
no equivale a tener esta linea base, y F1 se apoya en detalles que solo estan en
ella (`halfvec(768)`, HNSW `halfvec_ip_ops`, `stock_sku`).
