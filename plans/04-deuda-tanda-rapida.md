---
document: MVP StockyApp — deuda técnica, tanda rápida
role: plan de ejecución de los tres puntos de deuda de bajo riesgo
scope: fotos fantasma en el autoguardado, tipo de Buffer en R2 live y documentos con estado viejo
language: es
updated: 2026-12-05
depends_on: 00-referencia.md, 02-fases.md, 03-operacion.md
---

# 04 — Deuda técnica, tanda rápida

> Este archivo no añade producto ni fase nueva: paga tres puntos de deuda que el plan
> F0–F10 dejó abiertos y que **no cambian ningún contrato de `00`**. Si algo de aquí
> contradice `00`, gana `00`. Lo que no está en este archivo no entra: la foto visible
> en `live`, las métricas en memoria, el pool de pruebas y la verificación con
> credenciales quedan en sus propias tandas.

## 0. Punto de partida

`npm run verify:fast` está en verde: typecheck en `shared`, `backend` y `frontend`, y
176 pruebas. La tanda no puede dejar ese gate en rojo en ningún paso intermedio.

Invariantes que la tanda **no** puede romper:

| Invariante | Por qué importa aquí |
|---|---|
| D7 | `autoguardados` es el formulario en curso, no un borrador de catálogo. La tanda no mueve esa frontera. |
| I13 | SQL crudo parametrizado y migraciones idempotentes: la lectura nueva no lleva ORM. |
| I33 | El pixel es temporal, la evidencia no: filtrar la lectura no borra filas ni objetos. |
| Regla F1 | La autorización vive en `SURFACE_RULES`, no en el handler. La tanda no añade rutas. |

---

## D1 — Fotos fantasma al reabrir el autoguardado

### Qué pasa hoy

`GET /autoguardados` devuelve `foto_ids` tal como se guardaron. El barrido de retención
de F7 borra la fila de `fotos` y deja el identificador huérfano dentro del
`autoguardado`. Al reabrir el formulario, la lectura directa de
`abierto.foto_ids` deja un id inexistente y, con él, un `paso = 2` que ya no
corresponde a ninguna foto válida. El helper `depurarFotoIds` existe y está probado,
pero nadie lo llama.

### Decisión

Se filtra **al leer, en el servidor**, no al purgar ni en el navegador. Razones:

1. El conjunto de ids existentes solo lo conoce la base.
2. El filtro en la purga no cubre un borrado por cualquier otra causa.
3. El navegador no gana una consulta nueva ni una ruta nueva: la matriz de `00` §3
   queda idéntica.

La fila guardada **no se reescribe**: sigue mencionando el id; lo que cambia es lo que
la lectura devuelve. Así un `PATCH` posterior del formulario sigue siendo el único
camino que escribe `foto_ids`.

```mermaid
flowchart LR
  APP[Alta reabre formulario] --> GET[GET autoguardados]
  GET --> REPO[autoguardado list]
  REPO --> Q[Fotos existentes por ids]
  Q --> FILTRO[depurarFotoIds en servidor]
  FILTRO --> RES[Respuesta con ids vivos]
```

### Pasos

1. Añadir `fotosExistentes(ids: readonly string[]): Promise<Set<string>>` a la
   interfaz `CatalogRepository`, junto a `getFoto`.
2. Implementación Pg: `SELECT id FROM fotos WHERE id = ANY($1::uuid[])`; con la lista
   vacía devolver un `Set` vacío sin consultar.
3. Implementación fake: filtrar contra el mapa interno de `fotos`, sin copiar el mapa.
4. En el handler de `GET /autoguardados`: recolectar la unión de `foto_ids` de las
   filas devueltas, hacer **una** consulta y mapear cada fila con `depurarFotoIds`.
5. No tocar `PATCH` ni `POST`: la escritura sigue guardando lo que el formulario tiene.

### Aceptación

1. `POST /autoguardados` con un `uuid` inexistente en `foto_ids` y luego `GET` devuelve
   `foto_ids: []`.
2. Tras `POST /fotos` real, el `GET` devuelve exactamente ese id.
3. Con un id real y uno inexistente a la vez, solo vuelve el real y
   `autoguardadoNecesitaFotos` es verdadero.
4. La fila guardada en la base conserva los ids originales: el filtro es de lectura.
5. `verify:fast` en verde con al menos tres pruebas nuevas; `verify:full` sin cambios.

### Riesgo y mitigación

| Riesgo | Mitigación |
|---|---|
| N+1 consultas en la lista | una sola consulta por lote de ids |
| Divergencia entre Pg y fake | la prueba usa el fake; `verify:full` recorre la misma consulta dentro de la transacción revertida |

---

## D2 — El cuerpo de `fetch` tipado como `Buffer`

### Qué pasa hoy

`backend/src/storage/live.ts` pasa `options.body` (un `Buffer`) como cuerpo de `fetch`.
El typecheck del proyecto pasa, pero el chequeo estricto de los scripts marca ese
punto. Es deuda porque un `tsc` más estricto —el que alguien ejecutará algún día— falla
justo en el camino que sube bytes a R2.

### Paso 0 obligatorio: reproducir antes de tocar

Ejecutar el chequeo estricto sobre ese archivo y **capturar el código exacto** del
diagnóstico. Dos desenlaces posibles:

| Diagnóstico | Qué significa | Arreglo |
|---|---|---|
| `TS2322` o `TS2345` sobre `BodyInit` | `Buffer` es `Uint8Array<ArrayBufferLike>` y el cuerpo pide un buffer no compartido | copia tipada en `send()` |
| `TS2580` `Cannot find name Buffer` | el comando ad hoc no carga los tipos de Node | añadir `--types node` al comando; el código no cambia |

### Pasos (si es el primer caso)

1. En `send()`, calcular una vez `const body = options.body ? new Uint8Array(options.body) : undefined;`
   y pasarla al `fetch`. La construcción por longitud/tipado produce un buffer
   `ArrayBuffer`, que sí es `BodyInit`.
2. Firmar `x-amz-content-sha256` sobre los mismos bytes: la copia no altera el hash, y
   la firma se calcula antes de copiar.
3. Prohibido el `as unknown as`: si hace falta un cast, la solución está mal.
4. Añadir el script raíz `typecheck:strict` con la lista explícita de archivos del
   backend que ejercitan almacenamiento y scripts.
5. Integrarlo a `verify:fast` **solo** si deja cero diagnósticos. Si aparecen otros
   puntos, este plan se cierra con el arreglo de R2 y el resto se anota como deuda de
   la tanda de configuración de build y pruebas.

### Aceptación

1. El chequeo estricto termina con código 0 sobre el archivo.
2. `verify:fast` verde; ninguna prueba existente de almacenamiento cambia de
   comportamiento.
3. La firma sigue siendo la misma para los mismos bytes: subir, copiar, listar y borrar
   en modo `fake` no cambian; con `R2_MODE=live` la comprobación de `verify:full` sigue
   en verde.
4. Si se agregó `typecheck:strict` a `verify:fast`, el gate falla cuando se reintroduce
   el patrón viejo.

---

## D3 — Documentos con estado viejo

### Qué está mal

| Documento | Texto viejo | Realidad |
|---|---|---|
| `docs/estado-implementacion.md` | dice que la corrida de `verify:full` de F5 quedó pendiente por credenciales | F7 la dejó en verde el 2026-12-05 con 32 comprobaciones |
| `docs/estado-implementacion.md` | dice que el cableado de `depurarFotoIds` al formulario llega con F8 | queda resuelto en D1, y el filtro vive en el servidor |
| `docs/estado-implementacion.md` | describe el diagnóstico de `Buffer` como preexistente vivo | D2 lo elimina o lo convierte en decisión de comando |

### Pasos

1. Corregir las tres frases con el resultado real, sin borrar el historial de la fase.
2. Añadir al final una sección `Deuda técnica — tanda rápida` con fecha, qué se pagó,
   evidencia del gate y **qué queda en las otras tandas**: foto visible en `live`,
   métricas y rate limit en memoria, pool de pruebas de Windows, verificación con
   credenciales y rama de producción.
3. Actualizar `Última actualización` del encabezado.
4. No reescribir las notas de frontera de F2, F6 y F6.5: son históricas y correctas en
   su momento.

### Aceptación

1. Ninguna frase del documento describe como pendiente algo ya ejecutado.
2. La sección nueva nombra las tandas restantes sin prometer fechas ni esfuerzo.
3. Los enlaces relativos siguen resolviendo.

---

## Orden de ejecución y gate

```mermaid
flowchart TD
  D1[D1 filtro de fotos en autoguardado] --> G1[verify:fast]
  G1 --> D2[D2 tipado de Buffer]
  D2 --> G2[verify:fast y typecheck:strict]
  G2 --> D3[D3 documentos]
  D3 --> G3[verify:fast final]
```

| Paso | Gate | Criterio de corte |
|---|---|---|
| D1 | `verify:fast` | tres pruebas nuevas del filtro y ninguna regresión |
| D2 | `verify:fast` y `typecheck:strict` | cero diagnósticos en el chequeo estricto |
| D3 | `verify:fast` | documentos sin contradicciones internas |

`verify:full` no es requisito de corte de la tanda: D1 y D2 no cambian la línea base ni
el contrato. Se ejecuta cuando haya credenciales de `dev`, y su resultado se anota.

## Fuera de alcance

- Mostrar la foto después de subirla con `R2_MODE=live` (es capacidad, no limpieza).
- Mover métricas o rate limit a Postgres.
- Cambiar el pool de pruebas o el programa de tipos del builder de Angular.
- Migrar la rama de producción o correr `verify:smoke` contra producción.
