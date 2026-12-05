# Servicio de vision

Python 3.12 + FastAPI. Ver [`plans/00-referencia.md`](../plans/00-referencia.md) §5 y
[`plans/03-operacion.md`](../plans/03-operacion.md) §4 y §7.

**No es un workspace npm.** Los workspaces del repo son `shared`, `backend` y
`frontend`; este servicio vive aparte con su propio `requirements.txt` y se
verifica con `pytest`, no con `tsc`.

## Superficie

| Ruta | Metodo | Proposito |
|---|---|---|
| `/health` | GET | salud del proceso, 200 siempre. Es el healthcheck del servicio |
| `/ready` | GET | disponibilidad de inferencia y par de modelos; 503 hasta cargar |
| `/internal/embed` | POST | segmentacion + embedding 768d normalizado L2 + firma CIELAB |

No publica superficie de producto: `api` y `worker` lo alcanzan solo por la red
privada (`stockyvision.railway.internal`). No tiene dominio publico, y el
arranque no debe exponer uno: si detecta `RAILWAY_PUBLIC_DOMAIN`, responde 403 en
`/internal/embed` y nunca se declara listo.

## F3: inferencia real

Los modelos se cargan **una sola vez** en el `lifespan`. El backend se elige por
variable de entorno:

| Backend | Segmentacion | Embedding | Pesos |
|---|---|---|---|
| `heuristic` | separacion por color del borde (Otsu) | rejilla de grises suavizada | no |
| `dev` | separacion por color del borde (Otsu) | rejilla RGB determinista | no |
| `onnx` | BEN2 | DINOv3 ViT-B/16 768d | si, verificados por checksum |

`heuristic` y `dev` comparten el **mismo contrato JSON** que `onnx`: 768 floats
normalizados L2, `color_lab` de 3 componentes y `calidad` con `laplaciano`,
`brillo` y `aceptable`. El contrato se prueba en `tests/test_contract.py`; el
contenido del vector es del backend, la forma no cambia.

### Contrato `POST /internal/embed`

Multipart con el campo `photo`. Respuesta 200:

```json
{
  "embedding": [0.1, "..."],
  "color_lab": [52.3, 40.1, 12.0],
  "calidad": { "laplaciano": 120.5, "brillo": 0.48, "aceptable": true },
  "recorte_key": null,
  "latencia_ms": { "decode": 3.1, "segmentacion": 1.2, "embedding": 0.8, "total": 5.6 }
}
```

Errores estables:

| Codigo | HTTP | Cuando |
|---|---|---|
| `IMAGE_INVALID` | 422 | imagen ilegible, demasiado grande o sin calidad |
| `VISION_NOT_READY` | 503 | los backends no estan cargados |
| `ACCESO_PUBLICO_NO_PERMITIDO` | 403 | el servicio tiene dominio publico |
| `VISION_ERROR` | 500 | fallo inesperado de inferencia |

El pixel no se registra en logs y el vector no viaja en el cuerpo de error.

### `/ready` y par de modelos

`/ready` publica `status`, `segmentacion`, `embedding` y `model_pair`. `api`
compara ese par con la fila activa de `modelos_vision` en
`GET /health/model-pair` y rechaza la captura con 503 antes de inferir si no
coinciden (I12).

## Pesos y dependencias

- `requirements-runtime.txt`: FastAPI, Uvicorn, multipart, numpy y Pillow.
- `requirements-models.txt`: `onnxruntime` y `huggingface_hub`.
- `requirements.txt` (el que instala Railway): runtime + modelos, para que la
  imagen de `dev`/producción pueda cargar BEN2 y DINOv3.
- `requirements-dev.txt` (ambiente local delgado): solo runtime + pytest; no
  instala `onnxruntime`. Para probar `onnx` en local, instalar además
  `requirements-models.txt`.

`weights.py` resuelve cada peso en este orden: archivo local (`SEG_FILE` /
`EMBED_FILE`), descarga directa (`SEG_URL` / `EMBED_URL`) o `huggingface_hub`
(`SEG_REPO` / `EMBED_REPO`). `SEG_FILE` / `EMBED_FILE` también pueden ser la
ruta dentro del repo, por ejemplo `BEN2_Base.onnx` o `onnx/model.onnx`.

El checksum sale de `SEG_SHA256` / `EMBED_SHA256` cuando está definido; si no,
se usa el SHA-256 LFS que el propio repo publica en su metadata. Un `.onnx` con
datos externos (`model.onnx_data`) descarga y verifica también el sidecar. Sin
checksum verificable el servicio queda en 503.

## Local

```cmd
cd vision
python -m venv .venv
.venv\Scripts\pip install -r requirements-dev.txt
.venv\Scripts\python -m pytest -q
.venv\Scripts\python -m uvicorn app.main:app --reload --port 8000
```

O desde la raiz: `npm run vision:test` y `npm run vision:dev`.

Para el backend `onnx` en local hace falta `requirements-models.txt` y los pesos.
El ambiente delgado **no** los necesita: `heuristic`/`dev` corren sin red.

## Despliegue

Railway lo construye con Railpack (detecta `requirements.txt`) y arranca con el
comando que fija [`.railway/railway.ts`](../.railway/railway.ts):

```
uvicorn app.main:app --host 0.0.0.0 --port $PORT
```

El servicio permite dormir (`sleepApplication: true`): despierta con la primera
peticion, que es lo que conviene a un backend de inferencia sin trafico
constante. `/ready` queda en 503 mientras recarga.
