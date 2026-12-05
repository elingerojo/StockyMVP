# Servicio de vision

Python 3.12 + FastAPI. Ver [`plans/00-referencia.md`](../plans/00-referencia.md) §5 y
[`plans/03-operacion.md`](../plans/03-operacion.md) §4.

**No es un workspace npm.** Los workspaces del repo son `shared`, `backend` y
`frontend`; este servicio vive aparte con su propio `requirements.txt` y se
verifica con `pytest`, no con `tsc`.

## Por que Python

Es el stack que funciono rapido en Railway: el proceso arranca con `uvicorn`,
carga los modelos una sola vez en el `lifespan` y no necesita compilacion. El
plan no lo cambia por otro lenguaje; F0 lo corrige solo en el sentido de dejar
de llamarlo "workspace npm".

## Superficie

| Ruta | Metodo | Proposito |
|---|---|---|
| `/health` | GET | salud del proceso, 200 siempre. Es el healthcheck del servicio |
| `/ready` | GET | disponibilidad de inferencia; 503 hasta que los backends carguen |
| `/internal/embed` | POST | segmentacion + embedding 768d + firma CIELAB |

No publica superficie de producto: `api` y `worker` lo alcanzan solo por la red
privada (`stockyvision.railway.internal`). No tiene dominio publico, y el
arranque no debe exponer uno.

## Estado en F0

`/internal/embed` responde **501** a proposito. La segmentacion (BEN2) y el
embedding (DINOv3 ViT-B/16 768d) se cargan en el `lifespan` a partir de F3; hasta
entonces los backends `heuristic` y `dev` de `.env.example.vision` responden sin
pesos y `/ready` queda en 200. Devolver un vector vacio seria peor que un 501:
un cliente no puede confundirlo con una identificacion valida.

## Local

```cmd
cd vision
python -m venv .venv
.venv\Scripts\pip install -r requirements-dev.txt
.venv\Scripts\python -m pytest -q
.venv\Scripts\python -m uvicorn app.main:app --reload --port 8000
```

O desde la raiz: `npm run vision:test` y `npm run vision:dev`.

## Despliegue

Railway lo construye con Railpack (detecta `requirements.txt`) y arranca con el
comando que fija [`.railway/railway.ts`](../.railway/railway.ts):

```
uvicorn app.main:app --host 0.0.0.0 --port $PORT
```

El servicio permite dormir (`sleepApplication: true`): despierta con la primera
peticion, que es lo que conviene a un backend de inferencia sin trafico
constante.
