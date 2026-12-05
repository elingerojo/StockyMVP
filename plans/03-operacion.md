---
document: MVP StockyApp — operación y despliegue
role: gates, ambientes, aprovisionamiento, variables, credenciales, empaquetado de visión, runbook y trazabilidad
language: es
updated: 2026-12-04
depends_on: 00-referencia.md, 02-fases.md
---

# 03 — Operación y despliegue

## 1. Contrato de verificación

| Gate | Dónde | Incluye | Red | Disparo |
|---|---|---|---|---|
| `verify:fast` | local | `typecheck`, unitarias, contratos | no | cada cambio |
| `verify:full` | local dispara; servicios en `dev` | integración SQL en Neon `dev`, visión real del servicio `dev`, R2 `dev/`, e2e dentro de `dev` | sí | cierre de fase |
| `verify:smoke` | producción | salud y lecturas | sí, solo lectura | capacidad nueva |

Comandos:

```cmd
npm run verify:fast   :: typecheck + test (unitarias y contrato)
npm run verify:full   :: migración e integración en dev + e2e dentro de dev
npm run verify:smoke  :: salud y lecturas de produccion, solo lectura
```

Reglas:

- `verify:fast` no depende de credenciales.
- `verify:full` falla rápido si faltan credenciales de `dev`.
- `verify:smoke` nunca escribe, no migra, no crea altas, no registra movimientos y no purga.
- Ningún gate escribe en producción.
- Si una capacidad nueva solo se comprueba escribiendo, `verify:smoke` no la cubre y se declara.
- Cada fase de [`02-fases.md`](02-fases.md) indica su gate de corte.

## 2. Ambientes

| Ambiente | Uso | Base | Objetos | Visión | Red |
|---|---|---|---|---|---|
| local delgado | desarrollo y `verify:fast` | sin `DATABASE_URL` (modo `fake`) | `R2_MODE=fake` | `VISION_MODE=fake` | no |
| `dev` | integración y e2e | rama Neon `dev` | R2 prefijo `dev/` | servicio `vision` de `dev` | sí |
| producción | operación real | Neon producción | R2 producción | servicio `vision` de producción | sí, solo lectura en pruebas |

Flujo de sentido único: local → `dev` → producción. Nunca al revés. Producción es intocable por escritura en pruebas.

```mermaid
flowchart TD
  LOCAL[Local delgado] -->|verify:fast| FAST[Typecheck unitarias contratos]
  LOCAL -->|verify:full dispara| DEV[dev en la nube]
  DEV --> NEON[Brama Neon dev]
  DEV --> R2[Prefijo dev R2]
  DEV --> RAIL[api worker vision en Railway]
  DEV --> E2E[e2e dentro de dev]
  PROD[Produccion] -->|verify:smoke solo lectura| SMOKE[Salud y lecturas]
```

## 3. Topología de `dev`

| Componente | Configuración |
|---|---|
| GitHub | repo privado, rama `main`: los servicios de `dev` despliegan al hacer push y los de producción se despliegan a mano desde el mismo commit |
| Neon | rama `dev` independiente de producción; se recrea cuando hace falta |
| R2 | mismo bucket o bucket de `dev`, objetos bajo `dev/tmp/` y `dev/catalogo/`; el barrido de `dev` nunca toca el prefijo de producción |
| Railway `api` | servicio propio de `dev`, 1 instancia |
| Railway `worker` | servicio propio, proceso aparte, `WORKER_CONCURRENCY=1` |
| Railway `vision` | servicio propio, `heuristic`/`dev` hasta el cierre de F3, `onnx` después |
| Cloudflare | preview de `dev` con `API_ORIGIN` al `api` de `dev`, pass-through SSE |
| Datos | `dev` es sintético y desechable; no contiene datos reales |

## 4. Aprovisionamiento de `dev`

1. Crear la rama `dev` de Neon y obtener su `DATABASE_URL`.
2. Crear el repositorio privado en GitHub con la rama `main`, subir el commit inicial y conectar a esa rama los servicios de Railway y el Worker de Cloudflare.
3. Crear los servicios Railway `api`, `worker` y `vision` de `dev` con sus variables (sección 5).
4. Configurar el prefijo `dev/` de R2 y sus claves de acceso de `dev`.
5. Crear el preview de Cloudflare para `dev` con `API_ORIGIN` al `api` de `dev`, según el detalle y el ejemplo de §4.1.
6. Cargar variables y comprobar conectividad con el script de F0.
7. `npm run migrate` contra Neon `dev`; desplegar `vision` de `dev` y verificar `/ready` en 200.

### 4.1 Creación manual del Worker de Cloudflare

Cuatro piezas, todas a mano en el panel de Cloudflare:

1. **Worker con assets**: sirve el build de `frontend` como assets estáticos; no hay otro origen para la app.
2. **Variable de ambiente**: `API_ORIGIN` apunta al `api` de `dev`; el Worker solo proxya `/api/*` y hace pass-through de `text/event-stream`.
3. **Regla de borde** (solo con dominio propio en una zona): cache `Bypass` para `/api/*` con "bypass cache on cookie", para que un progreso de lote no se sirva a otra sesión. En `*.workers.dev` no hay zona, así que no se crea; hasta entonces la protección es el `Cache-Control: no-store` del middleware de sesión.
4. **Preview de `dev`**: nombre y dominio propios, distintos de los de producción.

Ejemplo de configuración, con el ambiente `dev` separado del de producción:

```jsonc
{
  "name": "stocky-web",
  "compatibility_date": "2026-12-01",
  "assets": { "directory": "./frontend/dist/frontend/browser" },
  "env": {
    "dev": {
      "name": "stocky-web-dev",
      "vars": { "API_ORIGIN": "https://api-dev.example.com" }
    }
  }
}
```

El Worker no reescribe `Set-Cookie` ni cabeceras de autenticación (§5.1).

## 5. Variables por ambiente

| Variable | Local | `dev` | Producción |
|---|---|---|---|
| `PORT` | 3000 | 3000 | 3000 |
| `DATABASE_URL` | sin definir (fake) | Neon `dev` | Neon producción |
| `R2_MODE` | `fake` | `live` | `live` |
| `R2_PREFIX` | — | `dev/` | — |
| `R2_BUCKET`, `R2_ENDPOINT` | — | R2 `dev` | R2 producción |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | — | claves `dev` | claves producción |
| `R2_PUBLIC_BASE_URL` | — | base `dev` | base producción |
| `VISION_MODE` | `fake` | `live` | `live` |
| `VISION_URL` | — | `vision` de `dev` | `vision` producción |
| `VISION_SEGMENTATION_BACKEND` | n/a | `heuristic` hasta F3, luego `onnx` | `onnx` |
| `VISION_EMBEDDING_BACKEND` | n/a | `dev` hasta F3, luego `onnx` | `onnx` |
| `VISION_TIMEOUT_MS` | — | sin definir (30000 en código) | sin definir (30000 en código) |
| `AUTH_MODE` | `fake` | `sesion` | `sesion` |
| `ADMIN_PIN` | — | hash | hash |
| `SESSION_COOKIE_NAME` | `__Host-sesion` | `__Host-sesion` | `__Host-sesion` |
| `SESSION_TTL_DIAS` | — | valor de `dev` | valor de producción |
| `ELEVACION_MIN` | 15 | 15 | 15 |
| `INVITACION_TTL_HORAS` | — | 72 | 72 |
| `CORS_ORIGIN` | `http://localhost:4200` | origen de `dev` | origen de producción |
| `API_ORIGIN` | `http://localhost:3000` | `api` de `dev` | `api` producción |
| `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_MAX` | valores de desarrollo | valores de `dev` | valores de producción |
| `PURGE_HOUR_UTC` | — | hora de `dev` | hora de producción |
| `LOTE_MAX_ITEMS` | valor de desarrollo | valor de `dev` | valor de producción |
| `WORKER_CONCURRENCY` | — | 1 | 1 |
| `WORKER_POLL_MS`, `WORKER_LEASE_SEG` | — | valores de `dev` | valores de producción |
| `SSE_HEARTBEAT_MS` | — | valor de `dev` | valor de producción |

Para el backend `onnx` de F3 se añaden: `SEG_FILE` y `EMBED_FILE` (ruta local de
los pesos), `SEG_URL` y `EMBED_URL` (descarga directa), `SEG_REPO` y `EMBED_REPO`
(descarga vía `huggingface_hub`), `SEG_SHA256` y `EMBED_SHA256` (**obligatorios**
para cargar: sin checksum el servicio queda en 503), `SEG_FILENAME` y
`EMBED_FILENAME`. El par declarado en `/ready` se ajusta con
`VISION_MODEL_PAIR_NAME`, `VISION_SEG_INPUT_SIZE`, `VISION_SEG_QUANT`,
`VISION_EMBED_DIM` y `VISION_EMBED_POOLING`, y debe coincidir con la fila activa
de `modelos_vision`.

`VISION_TIMEOUT_MS` es el timeout por intento contra `/internal/embed`, y existe
porque `vision` duerme: el primer llamado después del reposo paga el despertar.
Se reintenta **una sola vez** y solo ante un fallo transitorio (502, 503, 504 o
conexión cortada); un 403 de acceso público o el 501 de `EMBED_NO_IMPLEMENTADO`
son deterministas y fallan de inmediato con `VISION_NO_DISPONIBLE` (503), que ya
está marcado como reintentable en `LOTE_ITEM_ERROR_CODES`. El valor se ajusta
cuando F3 cargue los pesos, si el arranque en frío deja de caber en 30 s.
| `LOTE_RETENCION_DIAS` | — | valor de `dev` | valor de producción |
| `CAPTURA_RETENCION_DIAS` | 30 | 30 | 30 |
| `SENTRY_DSN` | opcional | proyecto único | proyecto único |
| `SENTRY_ENVIRONMENT` | `local` | `dev` | `production` |
| `SENTRY_SERVICE` | `api` | `api` / `worker` | `api` / `worker` |
| `LOG_LEVEL` | `INFO` | `INFO` | `INFO` |

Los umbrales de decisión **no** son variables de entorno: viven en `backend/src/decision/parameters.ts` con `version: 4`.

### 5.1 Cookies y borde

- **Un solo origen**: la app y `/api` comparten host a través del Worker. Sin CORS con credenciales —salvo el ambiente local, donde la web y el API usan puertos distintos y el API acepta una lista exacta de orígenes— y sin `SameSite=None`, que iOS bloquea.
- La cookie se llama `__Host-sesion`: ese prefijo obliga a `Secure`, `Path=/` y **prohíbe** `Domain`.
- `Set-Cookie` con `HttpOnly`, `Secure`, `SameSite=Lax`, `Max-Age` de un año, y `Cache-Control: no-store` en la respuesta.
- El Worker **no** reescribe `Set-Cookie` ni cabeceras de autenticación.
- Borde: regla de cache `Bypass` para `/api/*` con "bypass cache on cookie"; sin eso, un progreso de lote puede servirse a otra persona. Existe cuando el Worker tiene zona propia (F9); en `*.workers.dev` la cubre el `Cache-Control: no-store` del API.
- El grupo **Salud** se sirve sin cookie y sin cache: es la sonda de la plataforma y del monitoreo externo, y por eso el middleware de sesión lo excluye por ruta exacta.
- `/internal/embed` del servicio de visión **no se publica**: solo lo alcanzan `api` y `worker` por la red privada del proveedor, y el arranque falla si el servicio aparece con hostname público.
- Nada de Cloudflare Access ni Zero Trust: es un segundo inicio de sesión y suma fricción en lugar de quitarla.

## 6. Credenciales y rotación

- `ADMIN_PIN` es el único secreto del sistema: se guarda como hash en el entorno, se compara contra hash y nunca se registra.
- Los tokens de invitación y de sesión se generan con al menos 128 bits de azar y se guardan solo como hash; el token en claro existe únicamente en la respuesta que lo emite.
- Revocar un aparato o rotar `ADMIN_PIN` se registra con fecha y servicio en la bitácora de operación.
- Las claves de R2 son distintas para `dev` y producción; se rotan ante cambio de personal o sospecha.
- `DATABASE_URL` usa un rol por ambiente; se rota ante fuga.
- `SENTRY_DSN` es compartido por servicio con tags `service` y `environment`.
- Los secretos de producción nunca se cargan en local ni en `dev`.
- Cada rotación se registra con fecha y servicio en la bitácora de operación.

## 7. Empaquetado de visión

| Elemento | Definición |
|---|---|
| Comando | `uvicorn app.main:app --host 0.0.0.0 --port $PORT` |
| Contenedor | imagen CPU, ~4 GB, modelos cargados una vez en `lifespan` |
| Salud de proceso | `GET /health` responde 200 si el proceso vive |
| Disponibilidad de modelos | `GET /ready` responde 503 hasta cargar los modelos y 200 al terminar |
| Superficie | ninguna: `vision` no expone endpoints de negocio, solo `POST /internal/embed` y las sondas `/health` y `/ready` |
| Par de modelos | `vision` expone `/ready`; la comparación con la fila activa de `modelos_vision` la publica `api` en `GET /health/model-pair` |
| Pesos | descarga en build o arranque con verificación de checksum; `requirements-models` |
| Backends | `heuristic`/`dev` sin pesos hasta el cierre de F3; `onnx` con pesos desde entonces |
| Política de reinicio | reinicio automático; `/ready` en 503 mientras recarga |

## 8. Runbook

### 8.1 Despliegue de `dev`

1. Aprovisionar `dev` según la sección 4, con `main` al día y `verify:fast` en verde: los servicios de `dev` despliegan al hacer push.
2. `npm run migrate` con el `DATABASE_URL` de Neon `dev`.
3. Desplegar `vision` de `dev` y verificar `/ready` en 200.
4. Desplegar `api` de `dev` con las variables de la sección 5.
5. Desplegar `worker` de `dev` con `npm run worker`, `WORKER_CONCURRENCY=1` y `WORKER_LEASE_SEG`.
6. Desplegar el preview de Cloudflare con `API_ORIGIN` al `api` de `dev` y pass-through de `text/event-stream`.
7. Ejecutar `npm run verify:full`.
8. Para el cierre de F10, ejecutar `npm run e2e:dev:completo` y `npm run demo` con `E2E_ORIGIN` al Worker de `dev`; ambos enrolan su propio aparato y limpian lo que crean.

### 8.2 Despliegue de producción

1. Confirmar que `main` está en el commit que pasó `verify:full`: los servicios de producción no despliegan solos y se despliegan a mano desde aquí.
2. `npm run migrate` con el `DATABASE_URL` de producción.
3. Desplegar `vision` de producción con `onnx`, verificar `/ready` en 200 y comparar `/health/model-pair`.
4. Desplegar `api` con `VISION_MODE=live`, `R2_MODE=live`, `AUTH_MODE=sesion`, `SENTRY_DSN` y `CORS_ORIGIN`.
5. Desplegar `worker` con `npm run worker`, `WORKER_CONCURRENCY=1` y `WORKER_LEASE_SEG`.
6. Desplegar el Worker de Cloudflare con `API_ORIGIN` al `api` de producción y pass-through SSE.
7. Ejecutar `npm run verify:smoke` (solo lectura). Además de la salud, comprueba
   que `/api/v1/auth/sesion` sin cookie responde `401` con `Cache-Control:
   no-store` y `request_id`; sin dominio propio esa cabecera es la protección de
   `/api/*` (D36).

### 8.3 Pérdida de datos

No hay procedimiento de restauración en el MVP (D28): sin dump propio, sin simulacro, y la ventana de historia que el proveedor conserve por defecto no se verifica. Si la base se pierde, la recuperación es manual: catálogo y códigos se vuelven a dar de alta desde `/admin`, las existencias se reconstruyen con un conteo físico y las fotos de referencia se vuelven a tomar. Los pesos del modelo, en cambio, se recuperan solos: descarga con checksum, sin estado propio.

## 9. Trazabilidad criterio → fase → gate → entorno → comando

| Fase | Criterios en 02 | Gate | Entorno | Comando |
|---|---|---|---|---|
| F0 | 1–7 | `verify:fast` | local | `npm run verify:fast` |
| F1 | 1–14 | `verify:fast` + `verify:full` | local + `dev` | `npm run verify:fast`; `npm run verify:full` |
| F2 | 1–14 | `verify:fast` + `verify:full` | local + `dev` | `npm run verify:fast`; `npm run verify:full` |
| F3 | 1–7 | `verify:full` | `dev` | `npm run verify:full`; `npm run vision:shift` |
| F4 | 1–13 | `verify:full` | `dev` | `npm run verify:full` |
| F5 | 1–11 | `verify:full` | `dev` | `npm run verify:full` |
| F6 | 1–7 | `verify:fast` + `verify:full` | local + `dev` | `npm run verify:fast`; `npm run verify:full` |
| F6.5 | 1–13 | `verify:full` | `dev` | `npm run verify:full` |
| F7 | 1–10 | `verify:full` | `dev` | `npm run verify:full` |
| F8 | 1–14 | `verify:full` | `dev` | `npm run verify:full` |
| F9 | 1–5 | `verify:fast` + `verify:full` | local + `dev` | `npm run verify:fast`; `npm run verify:full` |
| F10 | 1–9 | `verify:full` + `verify:smoke` | `dev` + producción | `npm run verify:full`; `npm run e2e:dev:completo`; `npm run demo`; `npm run verify:smoke` |

