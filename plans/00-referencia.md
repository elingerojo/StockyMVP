---
document: MVP StockyApp — referencia
role: contexto autosuficiente para construir el MVP en un workspace vacío
scope: PWA de identificación de inventario visual para una sola tienda
language: es
updated: 2026-12-04
depends_on: []
---

# 00 — Referencia del MVP

> Este folder es todo el contexto del workspace nuevo. `00` es la raíz: ningún documento se necesita antes que él. El orden de lectura recomendado es `00` → `02` → `03`, y `01` se abre solo en las fases que tocan esquema. `depends_on` no es ese orden: lista el contexto que cada archivo da por sabido, así que `01` depende de `00`, `02` de `00` y `01`, y `03` de `00` y `02`. Si algo no está aquí, no se inventa. Al final de este archivo está el glosario: si un término resulta ambiguo, se resuelve allí antes de seguir.

## 1. Producto

PWA móvil de identificación de inventario visual para **una sola tienda** de decoración de eventos: bodas, cumpleaños, centros de mesa, candelabros, floreros, bases, mantelería, letreros y sillas especiales.

El operador **toma una foto** de una pieza y la app responde con una de cinco salidas:

| Salida | Cuándo | Qué ve el operador |
|---|---|---|
| **E0-V** variante exacta | coincidencia visual fuerte contra un SKU y color dentro de tolerancia | ficha de la variante y campo de cantidad |
| **E0-M** modelo identificado | la forma coincide con el producto padre, pero ninguna variante pasa el veto de color, o dos variantes del mismo padre no se separan | ficha del modelo, variantes conocidas y `Crear variante` |
| **E1** familia | hay vecindario pero no identidad | galería de 1–12 candidatos y `Ninguno de estos / Dar de alta` |
| **CATEGORIAS** | empate visual masivo entre candidatos | botones de categoría; al elegir se repite la búsqueda sin resubir la foto |
| **ALTA_MANUAL** | base vacía, evidencia insuficiente o evidencia solo de categoría | formulario de alta con la categoría sugerida precargada cuando exista; el flujo nunca termina en un callejón |

El contrato de la API conserva tres valores de `decision`: `PRODUCTOS`, `CATEGORIAS`, `ALTA_MANUAL`. Cinco salidas no caben en tres decisiones sin una regla escrita, así que la respuesta añade `salida`, calculada en el servidor y nunca enviada por el cliente.

**Identificar, no buscar. La app propone, la persona confirma.** Un "es este" erróneo contamina el stock, así que la confirmación humana es parte del producto.

### 1.1 Universo de identificación

La búsqueda corre **solo sobre SKUs con `estado_catalogo = 'ACTIVO'`**, con referencias `activo = true` y el `modelo_vision_id` del par activo. Un SKU en `BORRADOR` o `ARCHIVADO` no existe para la identificación: no entra en el top-12, no es candidato y no puede ganar.

Lo incompleto se acepta y se guarda para que el operador lo complete poco a poco; no es operativo y no se propone. La identificación usa **una sola imagen** por captura: no existen identificaciones de dos o más imágenes.

### 1.2 Motivo, salida y cascada

`motivo` es diagnóstico de máquina y se guarda junto a la captura. Nueve motivos se reparten en cinco salidas:

| `motivo` | `decision` | `salida` | `nivel` del ganador |
|---|---|---|---|
| `cold_start` | `ALTA_MANUAL` | `ALTA_MANUAL` | ninguno, base sin referencias |
| `sin_evidencia` | `ALTA_MANUAL` | `ALTA_MANUAL` | ninguno ≥ `sMin` |
| `coincidencia_variante` | `PRODUCTOS` | `E0_V` | `SKU` |
| `color_incompatible` | `PRODUCTOS` | `E0_M` | `PRODUCTO` con sus `SKU` vetados |
| `coincidencia_modelo` | `PRODUCTOS` | `E0_M` | `PRODUCTO` ≥ `sGris`, o dos `SKU` gemelos del mismo padre |
| `zona_gris` | `PRODUCTOS` | `E1` | `PRODUCTO` en `[sMin, sGris)` |
| `candidatos_debiles` | `PRODUCTOS` | `E1` | vecindario apenas ≥ `sMin` |
| `empate_visual` | `CATEGORIAS` | `CATEGORIAS` | empate por `stdEmpate` o `rangeEmpate` |
| `nivel_categoria` | `ALTA_MANUAL` | `ALTA_MANUAL` | solo referencias de nivel `CATEGORIA` |

La cascada se evalúa en este orden y el primer disparo gana:

1. sin referencias activas → `cold_start`
2. ningún vecino ≥ `sMin` → `sin_evidencia`
3. `SKU` ≥ `sE0`, `delta_e` ≤ `deltaEVeto` y `gap` ≥ `gapE0` → `coincidencia_variante`
4. `SKU` ≥ `sE0` con `delta_e` > `deltaEVeto` → `color_incompatible`
5. `SKU` ≥ `sE0` con color en tolerancia y `gap` < `gapE0` entre variantes del mismo padre → `coincidencia_modelo`
6. `PRODUCTO` ≥ `sGris` y `gap` ≥ `gapE0` frente a cualquier otro producto distinto → `coincidencia_modelo`
7. dispersión por encima de `stdEmpate` o `rangeEmpate` → `empate_visual`
8. `PRODUCTO` en `[sMin, sGris)` → `zona_gris`
9. vecinos solo débiles ≥ `sMin` → `candidatos_debiles`
10. solo referencias de nivel `CATEGORIA` → `nivel_categoria`

Un `gap` corto entre variantes del mismo padre significa que el modelo es seguro y la variante no: la lista de variantes es la respuesta. Un `gap` corto entre productos distintos **no** es `E0_M`; cae en `empate_visual` o `zona_gris`.

El veto de color compara el color medido de la captura contra un solo número por variante, `skus.color_lab`, que es el medoid de sus referencias activas. Una foto mala no reescribe la identidad del SKU, y una variante sin color medido no puede estar `ACTIVO`, así que el veto nunca se enfrenta a un lado derecho vacío.

La categoría sugerida viaja en `candidatos[]` con `nivel = CATEGORIA`, nunca de vuelta por `categoria_id`: el campo de la petición filtra la búsqueda, el de la respuesta alimenta el alta.

El nivel de experiencia no cambia `decision`, `motivo`, `salida` ni `metricas`; cambia las capacidades que la UI puede ofrecer, que el servidor evalúa y envía en `flags`, y la presentación ya versionada.

### 1.3 Modo ráfaga diferido

Captura, alta rápida, movimiento, feedback, promoción y archivado admiten una variante opcional en lote. El operador fotografía piezas sin esperar la decisión; la foto vive en la **Bandeja** del navegador (IndexedDB) y, con red, se encola un **lote** que un worker procesa en segundo plano; el progreso llega por SSE.

El lote **no es otro producto**: al terminar, cada foto tiene su `captura_id` y una de las cinco salidas. Lo único que cambia es **cuándo** se ejecuta `POST /capturas`.

Regla fija: **el lote produce propuestas, nunca efectos.** Un lote de capturas no escribe movimientos, no crea altas ni cambia `estado_catalogo`. Todo lo que escribe pasa por una **cola de revisión** y solo se aplica cuando una persona confirma un segundo lote, el de efectos.

Quien abre el lote lo cierra: el operador que inicia la ráfaga confirma el lote de efectos sin cambiar de credencial ni de pantalla. El lote de efectos solo puede contener operaciones que ese mismo operador podría ejecutar de a una.

La **Bandeja** tiene tope `LOTE_MAX_ITEMS`, el mismo número que acepta el servidor y tomado de `shared`: una sola cifra, para que el cliente no acumule más de lo que el envío va a aceptar. Al llegar al tope, la acción principal pasa a ser enviar, y una captura nueva exige enviar o descartar una. La bandeja **nunca se vacía sola**: descartar es una acción explícita con confirmación, porque hasta que el servidor recibe la foto esa es la única copia que existe. Cada foto muestra su antigüedad. Una foto se libera solo cuando su ítem quedó `OK` u `OMITIDO`; un ítem en `ERROR` conserva la suya para poder reintentar. La Bandeja existe solo con `puede_lote` verdadero: sin esa capacidad no hay ráfaga y cada foto se resuelve al instante. Si el nivel baja con fotos dentro, se envían como capturas individuales, una por una, y ninguna se descarta sola.

### 1.4 Escape no bloqueante: pendiente de triage

Toda pantalla de resultado ofrece una acción de escape: **dejar la pieza pendiente de triage**. No es una sexta salida ni un producto: es el estado de una captura que el operador no pudo resolver y que la administración revisará después.

Un pendiente no crea producto ni SKU, no escribe movimientos, no cambia `estado_catalogo` y no entra en identificación. Está disponible en **todos** los niveles, porque no es una capacidad sino una salida. Nunca se presenta como la opción principal: va al final, como `Ninguno de estos / Dar de alta` en E1, y su antigüedad es visible en la pantalla que lo atiende. La retención de medios no lo exime: pasados los días de retención la foto se retira y lo que queda para revisarlo es su antigüedad, su decisión y su `motivo`.

## 2. Alcance excluido

| Fuera del MVP | Se reabre con |
|---|---|
| Catálogo público, carrito, pagos | sitio público + multi-tenancy + legal completo |
| Sitio de colaboradores, wiki, LICENSE público | repo público con MIT y documentación de arranque |
| Multi-tenancy | segunda tienda |
| Edición de identidad en un SKU `ACTIVO` (fotos, re-embedding) | versionado de evidencia |
| IA generativa para identidad o categoría | costo y calidad validados |
| Facturación o monetización | terceros a quienes cobrar |
| CI/CD remoto | mover el gate a un runner |
| Respaldos propios, dump y simulacro de restauración | el libro de stock adquiere valor contable o entra un segundo local |
| ORM o query builder | nunca en este producto |
| Redis, BullMQ, SQS, Kafka | volumen que `SKIP LOCKED` no absorba |
| WebSockets bidireccionales | progreso bidireccional |
| Lotes de precios y de fusión de productos | urgencia demostrada |
| Tope de gasto del worker de visión | costo fuera de control |

## 3. Roles y acceso

| Rol | Quién | Superficie | Cómo se identifica |
|---|---|---|---|
| **Operador** | dueño o ayudante | app móvil | sesión de dispositivo en cookie `__Host-sesion` |
| **Administración** | dueño o persona de confianza | `/admin` | la misma sesión, elevada con `ADMIN_PIN` |
| **Dueño de la aplicación** | quien opera infraestructura | consolas Railway, Neon, R2, Cloudflare | no es rol de la app |
| Público | visitantes anónimos | ninguna | fuera |
| Programador colaborador | terceros | ninguna | fuera |

Administración no es identidad, es pantalla que exige elevación. `ADMIN_PIN` es el único secreto del sistema y solo se escribe para elevar una sesión o para enrolar el primer aparato; quien lo tiene ejerce ambos roles. `x-session-id` sobrevive solo para el preset de experiencia y no es una credencial.

Matriz de acceso, una fila por grupo de §9 (administración incluye operador):

| Grupo | Sin sesión | Sesión de dispositivo | Sesión elevada |
|---|---|---|---|
| Salud: `GET /health`, `/health/db`, `/health/vision`, `/health/model-pair` | sí, solo estado y código, nunca datos | sí | sí |
| `POST /auth/enrolar` | sí, el token de invitación es la credencial | — | — |
| `POST /auth/elevar`, `POST /auth/salir`, `GET /auth/sesion` | no | sí | sí |
| `POST /auth/invitaciones`, `GET /auth/dispositivos`, `DELETE /auth/dispositivos/:id` | no | no | sí |
| Capturas: `POST /capturas`, `POST /capturas/:id/drilldown`, `POST /capturas/:id/feedback` | no | sí | sí |
| Capturas: `GET /capturas` | no | no | sí |
| Fotos: `POST /fotos`; `GET /files/:token` solo con `R2_MODE=fake` | no | sí | sí |
| Catálogo modelo: `GET /productos/:id`, `POST /productos`, `POST /productos/borrador`, `POST /productos/:id/skus` | no | sí | sí |
| Catálogo modelo: `GET /productos`, `PATCH /productos/:id`, `POST /productos/:id/merge`, `POST /productos/:id/archivar`, `POST /productos/:id/reactivar` | no | no | sí |
| Catálogo variante: `GET /skus`, `GET /skus/:id`, `POST /skus`, `POST /skus/:id/promover`, `POST /skus/:id/archivar` | no | sí | sí |
| Catálogo variante: `PATCH /skus/:id` | no | no | sí |
| Stock: `POST /movimientos` | no | sí | sí |
| Catálogos: `GET /categorias`, `GET /unidades`, `GET /ubicaciones` | no | sí | sí |
| Catálogos: altas de categorías y ubicaciones | no | sí | sí |
| Catálogos: altas de unidades | no | no | sí |
| Experiencia: `GET /experience`, `PUT /experience/preset`, `POST /experience/activity` | no | sí | sí |
| Experiencia: `PUT /experience`, `GET /experience/history` | no | no | sí |
| Autoguardado: `GET`, `POST`, `PATCH`, `DELETE /autoguardados` | no | sí | sí |
| Lotes: `POST /lotes`, `GET /lotes`, `GET /lotes/:id`, `GET /lotes/:id/items`, `GET /lotes/:id/eventos`, `POST /lotes/:id/reintentar`, `POST /lotes/:id/cancelar` | no | sí | sí |
| Operación: `GET /metrics/latencies`, `POST /maintenance/purge` | no | no | sí |

Fuera de la tabla:

- El grupo **Salud** es público y responde solo con estado y código; nunca cuenta filas, ni nombres de modelos, ni versiones de dependencias.
- `/internal/embed` **no es superficie de la app**: no se publica, solo lo alcanzan `api` y `worker` por la red privada del proveedor, y el arranque verifica que el servicio no tenga hostname público.
- El servicio `vision` **no publica superficie**: sus únicas rutas son `POST /internal/embed`, `/health` y `/ready`. Todo lo que lee base de datos y agrega estado lo publica `api`, incluido `GET /health/model-pair`, que compara la fila activa de `modelos_vision` con `/ready`.

La sesión de dispositivo **no separa personas**: el aparato es la credencial y la confianza es del entorno, así que la sesión ve el catálogo completo, margen incluido, y ninguna lectura ni escritura se recorta por persona.

La autoridad sigue a la **operación**: quien abre un lote lo cierra. `POST /lotes` solo admite las operaciones listadas en D13 de §7 y resuelve la autorización **al encolar**, nunca al procesar; el worker aplica con su credencial de servicio y sin contexto de operador.

El reparto es de alcance, no de jerarquía. La **elevación** protege el tenant: fusión, purga, nivel de experiencia, métricas, lecturas globales y el catálogo de unidades. La **sesión de dispositivo** hace el trabajo: identificar, dar de alta, completar un borrador, promover, archivar y mover stock, también dentro de un lote.

El **nivel de experiencia** no es una credencial: limita lo que está disponible *todavía*, no lo que le corresponde. Se evalúa al encolar y responde un `code` propio, `NIVEL_INSUFICIENTE`, para que la UI diga qué falta en lugar de aparentar un `403` de permisos.

### 3.1 Autenticación: invitación, sesión y elevación

Tres piezas, tres vidas:

| Pieza | Vida | Dónde vive | Para qué |
|---|---|---|---|
| **Invitación** | 72 horas, un solo uso | enlace cuyo token viaja en el fragmento `#i=…` | enrolar un aparato sin que nadie escriba un secreto |
| **Sesión de dispositivo** | 1 año, revocable | cookie `__Host-sesion`, `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/` | trabajo diario con cero fricción |
| **Elevación** | 15 minutos | `sesiones_dispositivos.elevada_hasta` | acciones destructivas |

Reglas:

- **Un solo secreto en el sistema**: `ADMIN_PIN`, comparado contra hash, usado para elevar y para enrolar el primer aparato. No hay PIN de operador.
- **Ningún token se guarda ni se lee en JavaScript.** La sesión es una cookie `HttpOnly` que sostiene el navegador; el cliente no toca `localStorage` ni conoce token alguno. Un token que el cliente deba sostener es el eslabón débil, y en iOS es además el que desaparece.
- El enlace de invitación lleva el token en el **fragmento**, que no se envía al servidor y por lo tanto no aparece en logs ni en `Referer`. La app lo lee de `location.hash`, lo canjea en un `POST` y lo borra de la barra.
- **Consumo atómico**: `UPDATE invitaciones SET consumida_en = now() WHERE token_hash = $1 AND consumida_en IS NULL AND expira_en > now() RETURNING *`. Sin fila devuelta, la invitación no existe.
- Una invitación enrola **un aparato** y lleva etiqueta; la etiqueta describe el aparato y es el único rastro, porque no se guarda identidad de persona.
- **Revocar es obligatorio**: `/admin` lista los aparatos con etiqueta, último uso y botón de expulsión. Un secreto de un año necesita puerta de salida.
- Todo es **primera parte**: la app y `/api` comparten un origen a través del Worker, así que en `dev` y en producción no hay CORS con credenciales ni `SameSite=None`, y la cookie funciona en iOS y en la PWA instalada. La excepción es el ambiente local, donde la web y el API corren en puertos distintos: ahí el API acepta una lista exacta de orígenes con credenciales, y ningún otro origen entra. El API responde con `Cache-Control: no-store` y el borde no cachea `/api/*`.

## 4. Flujos y asincronía

Criterio de continuidad entre sesiones: si el estado vive en Postgres o IndexedDB, sobrevive; si vive solo en memoria del proceso, no.

Mecanismos de asincronía permitidos, todos persistidos:

1. **Cola offline en IndexedDB** — captura pendiente (`client_captura_id`), movimiento pendiente (`client_movimiento_id`) y foto de Bandeja (`client_item_id`).
2. **Borrador de catálogo** — `BORRADOR` → `ACTIVO` con stock 0; un SKU en `BORRADOR` o `ARCHIVADO` no admite movimientos.
3. **Autoguardado de formulario** — `autoguardados`, compartido entre la app y `/admin`; no participa en identificación ni stock.
4. **Purga nocturna** — `activo` → `agotado` a los 60 días → `purgado`.
5. **Cola de servidor** — `lotes` y `lote_items`; el API responde `202` con `lote_id`; el worker consume con `FOR UPDATE SKIP LOCKED`.
6. **Progreso por SSE** — `GET /lotes/:id/eventos` con `pg_notify`; `GET /lotes/:id` como respaldo de polling. Se autentica con la misma cookie, así que el navegador la envía sola y el cliente usa `EventSource` sin cabeceras ni secretos en la URL.

| Flujo asíncrono | Entrada | Cruza sesión |
|---|---|---|
| Identificar sin red | `POST /capturas` en cola | sí |
| Registrar movimiento sin red | `POST /movimientos` en cola | sí |
| Drill-down diferido | `POST /capturas/:id/drilldown` sobre captura persistida | sí |
| Alta rápida | `POST /productos` en `BORRADOR` | sí |
| Autoguardado | `/autoguardados` | sí |
| Lote de capturas | `POST /lotes` | sí |
| Lote de efectos | `POST /lotes` con `confirmado_en` | sí |
| Reintentar / cancelar | `POST /lotes/:id/reintentar`, `/cancelar` | sí |

```mermaid
flowchart TD
  OP[Operador con sesion de dispositivo] --> CAP[Captura de pieza]
  CAP -->|con red| DEC[Decision en linea]
  CAP -->|modo rafaga| INB[Bandeja IndexedDB]
  INB -->|con red| LOTE[POST lotes 202 con lote_id]
  LOTE --> SSE[Progreso por SSE]
  SSE --> REV[Cola de revision]
  REV -->|confirmar lote de efectos| MOV[Registrar movimiento]
  DEC --> SAL[E0V E0M E1 CATEGORIAS ALTA_MANUAL]
  SAL --> MOV
```

## 5. Stack y arquitectura

| Capa | Tecnología | Responsabilidad |
|---|---|---|
| Web | Angular 22 standalone, signals, zoneless, Tailwind 4, Service Worker, IndexedDB, cliente SSE | captura, compresión, calidad local, Bandeja, cola offline, progreso, resultado, alta, stock |
| Edge | Cloudflare Worker de assets + proxy `/api` con pass-through de `text/event-stream` | servir el build, un solo origen, no bufferizar el stream |
| API | Node 24 + TypeScript ESM + Express 5, zod, `pg` crudo | orquestación, decisión, stock, auditoría, encolado, fan-out SSE |
| Worker | Node 24 + TypeScript ESM + `pg` crudo, proceso aparte | consumir `lotes`, llamar a visión, aplicar efectos confirmados, publicar progreso |
| Visión | Python 3.12 + FastAPI + `onnxruntime`, BEN2 + DINOv3 ViT-B/16 768d, CIELAB | segmentar, embedding, firma de color, calidad |
| Datos | Neon Postgres + `pgvector` con `halfvec(768)` e índice `halfvec_ip_ops` | relacional + vectores en un motor |
| Objetos | Cloudflare R2 compatible S3 | originales, recortes, miniaturas |
| Observabilidad | logs JSON + `request_id` + métricas de latencia + Sentry | diagnosticar sin filtrar datos |
| Pruebas | Vitest, Playwright, pytest | unitarias, contrato, integración y e2e |

```mermaid
flowchart LR
  PWA[Angular 22 PWA] -->|JSON y multipart| W[Cloudflare Worker]
  PWA -->|SSE| W
  W --> API[Express 5 API]
  API --> PG[(Neon Postgres pgvector y cola)]
  API --> R2[(Cloudflare R2)]
  API -->|HTTP interno| VIS[FastAPI vision]
  WRK[Worker de lotes] -->|SKIP LOCKED| PG
  WRK -->|HTTP interno| VIS
  WRK -->|pg_notify| PG
```

| Servicio | Plataforma | Nota |
|---|---|---|
| `web` | Cloudflare Worker | estáticos + proxy, un origen |
| `api` | Railway | 1 instancia, mantiene el listener de `pg_notify` |
| `worker` | Railway | proceso aparte, misma imagen, sin tráfico del navegador |
| `vision` | Railway CPU | ~4 GB, modelos cargados una vez en `lifespan` |
| `db` | Neon Postgres | `pgvector` con `vector` y `halfvec` |
| `objects` | Cloudflare R2 | bucket privado; la base guarda claves |

El backend normaliza L2 el embedding antes de escribirlo.

## 6. Invariantes

| # | Invariante | Consecuencia |
|---|---|---|
| I1 | Identificar, no buscar | sin identificador no hay movimiento |
| I2 | La persona confirma | la app propone y el feedback queda registrado con su resultado y su fecha |
| I3 | El color medido es identidad; el declarado es descripción | `color_hex`/`color_lab` se miden y vetan con CIEDE2000; el `color_lab` de la variante es el medoid de sus referencias activas y el color en `atributos` solo describe |
| I4a | Una captura, una imagen | la identificación usa exactamente una foto; no existen capturas de dos o más imágenes |
| I4b | Dos imágenes para estar completo | un SKU `ACTIVO` exige al menos dos imágenes; con menos queda en `BORRADOR` y no es operativo |
| I5 | Sin foto de fondo vacío | se segmenta |
| I6 | Top-12 más dispersión, por nivel | cada nivel contra su propio umbral |
| I7 | Cold start honesto | base vacía implica `ALTA_MANUAL` |
| I8 | El stock es un libro | derivado de `movimientos`; concurrencia bloqueando la fila del SKU |
| I9 | El alta crea identidad, no existencias | stock 0; `BORRADOR` no admite movimientos |
| I10 | Modo `live`/`fake` con verificación híbrida | dobles para unitarias y contrato; integración y e2e contra servicios reales de `dev`; producción sin escritura en pruebas; un doble nunca sustituye el contrato real cuando ese contrato es el objeto |
| I11 | Umbrales en código y versionados | afinarlos exige subir `version` y reiniciar |
| I12 | Un solo espacio vectorial a la vez | handshake del par de modelos al arrancar |
| I13 | SQL crudo parametrizado | sin ORM; migraciones idempotentes |
| I14 | Secretos solo en el backend | el navegador recibe una URL base, nunca una clave |
| I15 | Una sola tabla de referencias visuales | cada imagen con embedding pertenece a un nivel exacto |
| I16 | Una variante por combinación de atributos | índice único parcial sobre el estado activo |
| I17 | Sin variante activa bajo un padre inactivo | archivar un producto arrastra sus SKU `ACTIVO`; un producto puede estar `ACTIVO` sin variantes, que es el estado de modelo que habilita `E0_M` |
| I18 | El movimiento guarda el precio del momento | `precio_unitario_momento` y `costo_unitario_momento` no se recalculan |
| I19 | Todo lote es idempotente | `client_lote_id` es único global y `client_item_id` es único dentro de su lote; repetir un lote devuelve el original y nunca fusiona contenido nuevo |
| I20 | Un lote de capturas no aplica efectos | produce propuestas; efectos solo desde lote confirmado |
| I21 | El error parcial es estado de primera clase | `PARCIAL` es visible, consultable y reintentable |
| I22 | La cola es una tabla, no un servicio | `SKIP LOCKED`; sin broker externo |
| I23 | El stock masivo sigue siendo libro | los movimientos se aplican ítem por ítem |
| I24 | Tres ambientes de sentido único | producción intocable por escritura en pruebas |
| I25 | Toda verificación declara gate, entorno y costo | nada consume red sin declararlo |
| I26 | `dev` es sintético y desechable | rama Neon `dev` y objetos R2 bajo `dev/` |
| I27 | El borrador no existe para la búsqueda | solo `estado_catalogo = 'ACTIVO'` entra al universo de identificación; lo incompleto se guarda y se completa, nunca se propone |
| I28 | Quien abre el lote lo cierra | un lote solo contiene operaciones que el mismo operador podría ejecutar de a una; la autorización se resuelve al encolar, no al procesar |
| I29 | El pendiente no es identidad | un fallback no crea producto ni SKU, no escribe movimientos y no cambia `estado_catalogo`; vive como estado de la captura |
| I30 | Ningún token vive en el cliente | la sesión es una cookie `HttpOnly`; el cliente no guarda credenciales ni las lee, y ningún secreto viaja en una URL salvo la invitación de un solo uso |
| I31 | El color de identidad se mide, no se copia | `skus.color_lab` es el medoid de sus referencias activas, recalculado al crearlas o desactivarlas; un `ACTIVO` sin él no existe y ninguna petición lo escribe a mano |
| I32 | El aparato no es la persona | no se guarda identidad de persona: la etiqueta describe el aparato y ninguna regla, lectura o conflicto se resuelve por quién |
| I33 | El pixel es temporal, la evidencia no | a los días de retención se borra la foto temporal de la captura y se conserva su fila con decisión, motivo, `scores` y métricas |
| I34 | La estantería está en el nombre | toda foto vive en `tmp/` o en `catalogo/`, y `fotos.permanente` está atado al prefijo por `CHECK`; el limpiador solo puede tocar `tmp/` |

## 7. Decisiones cerradas

| # | Decisión | Resolución |
|---|---|---|
| D1 | Segundo PIN para `/admin` | sí: `ADMIN_PIN` verificado en servidor |
| D2 | Proyectos de Sentry | uno; tags `service` y `environment` |
| D3 | Migraciones | una línea base aplicada con el mismo comando a Neon `dev` y a producción |
| D4 | Calibración con set dorado | no en el MVP; parámetros heredados y test de regresión |
| D5 | ¿SKU en `BORRADOR` recibe movimientos? | no; toda entrada exige SKU `ACTIVO` |
| D6 | ¿Precio heredado del padre? | no; estricto en el SKU, sin `COALESCE` |
| D7 | ¿Se elimina `autoguardados`? | no; queda como formulario de alta guardado, compartido entre la app y `/admin` |
| D8 | ¿Columna `stock_actual` cacheada? | no; stock derivado, concurrencia por bloqueo de fila |
| D9 | ¿Referencias visuales de nivel modelo automáticas? | no; se crean a mano o en el merge |
| D10 | ¿Dónde corre el procesamiento masivo? | worker aparte en Railway, misma imagen, `npm run worker` |
| D11 | ¿Tecnología de cola? | tabla Postgres con `SKIP LOCKED` |
| D12 | ¿SSE o WebSockets? | solo SSE; `GET /lotes/:id` como respaldo |
| D13 | ¿Qué interacciones tienen lote? | capturas, altas rápidas, movimientos, feedback, promociones, archivados |
| D14 | ¿Un lote aplica efectos directamente? | no; todo pasa por la cola de revisión |
| D15 | ¿Cómo se reabre el drill-down diferido? | nueva consulta con parámetros vigentes y fila hija en `captura_drilldowns` |
| D16 | ¿Cómo se verifica? | `verify:fast` local, `verify:full` contra `dev`, e2e dentro de `dev` |
| D17 | ¿Topología de `dev`? | rama Neon `dev`, prefijo R2 `dev/`, servicios Railway separados |
| D18 | ¿Smoke de producción? | gate separado, solo lectura, disparado por capacidad nueva |
| D19 | ¿Empaquetado de visión? | comando real, contenedor, healthcheck, modelos aparte, pesos con descarga verificada, ONNX al cerrar F3 |
| D20 | ¿Qué responde un alta incompleta? | `201` con `estado_catalogo = 'BORRADOR'` y `faltantes`; el error de completitud aparece solo al promover |
| D21 | ¿Dónde vive la salida de presentación? | en la respuesta y en `capturas.salida`, con `presentacion_version` |
| D22 | ¿Quién promueve y quién archiva? | el operador, también dentro de un lote; `ADMIN_PIN` queda para fusión, purga, experiencia, métricas y el catálogo de unidades |
| D23 | ¿Qué es un fallback? | una captura en estado pendiente de triage; nunca un producto placeholder |
| D24 | ¿Cómo se autentica el operador? | sesión de dispositivo en cookie `HttpOnly`, emitida al canjear una invitación de un solo uso; `ADMIN_PIN` solo eleva |
| D25 | ¿Cómo se autentica el stream SSE? | con la misma cookie; el navegador la envía sola y `EventSource` funciona sin cabeceras ni ticket en la URL |
| D26 | ¿De dónde sale el color del SKU que alimenta el veto? | del medoid de sus referencias activas, recalculado en la transacción que las crea o desactiva; `color_lab` es obligatorio para `ACTIVO` |
| D27 | ¿Cuánto vive la imagen de una captura? | `CAPTURA_RETENCION_DIAS` = 30, sin exención: se borra el objeto, la fila queda con medios retirados y la metadata es permanente |
| D28 | ¿Hay respaldos? | no en el MVP: sin dump propio y sin simulacro; lo único disponible es la ventana de historia que el proveedor conserve por defecto, y no se verifica |
| D29 | ¿`metricas` cambia con el nivel? | no: objeto idéntico y guardado completo; `flags` es una lista cerrada de negaciones, `puede_lote` y `puede_catalogo` |
| D30 | ¿Qué códigos puede escribir un ítem de lote? | una lista cerrada en `shared` con mapa de reintento; la base solo valida la forma `^[A-Z][A-Z_]*$` |
| D31 | ¿Cómo se administra la Bandeja? | tope igual a `LOTE_MAX_ITEMS`, descarte solo explícito y liberación por ítem: `OK` u `OMITIDO` liberan, `ERROR` conserva |
| D32 | ¿Puede un producto quedar `ACTIVO` sin variantes? | sí, es el estado de modelo que habilita `E0_M`; lo prohibido es un SKU `ACTIVO` bajo un padre inactivo, y archivar el producto arrastra sus variantes |
| D33 | ¿Dónde vive una imagen? | en un solo cuaderno, `fotos`, con dos estanterías por prefijo (`tmp/` y `catalogo/`); la copia a `catalogo/` es la graduación y el limpiador solo mira `tmp/` |
| D34 | ¿Qué pasa con la Bandeja si el nivel no permite lotes? | no se abre; si el nivel baja con fotos dentro, se envían como capturas individuales y ninguna se descarta sola |
| D35 | ¿De dónde se despliega? | repo privado en GitHub, rama `main`, conectada a Railway y a Cloudflare; `dev` despliega al hacer push y producción se despliega a mano desde el mismo `main`, con `verify:fast` en verde antes de subir |
| D36 | ¿Dominio propio o `*.workers.dev`? | `*.workers.dev` en todo el MVP: sin zona no hay Cache Rules ni certificados propios que administrar, y la protección de `/api/*` es el `Cache-Control: no-store` que ya envía la sesión. Un dominio propio, si llega, entra por F9 y trae consigo la regla de borde `Bypass` |

## 8. Modelo de datos — reglas

El DDL completo vive en [`01-esquema-ddl.md`](01-esquema-ddl.md).

- `stock = suma de movimientos`; un movimiento no puede dejar stock negativo; `client_movimiento_id` lo hace idempotente. Un movimiento sobre SKU en `BORRADOR` o `ARCHIVADO` se rechaza con `409`.
- La API normaliza L2 el embedding en float64 antes de escribir; la consulta usa el tipo y el cast de `01`.
- `referencias_visuales` guarda foto y vector en la misma fila con un solo nivel de dueño; la búsqueda filtra por `activo = true`, por el `modelo_vision_id` del par activo y por `estado_catalogo = 'ACTIVO'` del dueño, y devuelve el top de cada nivel por separado.
- `referencias_visuales.color_lab` guarda la firma de color de cada foto; `skus.color_lab` es el medoid de las referencias activas y se recalcula en la misma transacción que las crea, desactiva o purga. Ningún otro camino escribe ese vector.
- Un `BORRADOR` acumula fotos y campos hasta estar completo; puede recibir imágenes nuevas con el tiempo, y un `ACTIVO` no cambia su identidad. Un borrador no recibe movimientos y no participa en la identificación.
- `capturas.salida` y `capturas.presentacion_version` guardan la salida que se mostró y la versión de la regla de presentación; `motivo` sigue siendo el diagnóstico de máquina.
- `lotes.credencial` (`dispositivo` o `elevada`) se escribe al encolar y es procedencia, no autorización: el worker aplica sin distinguirla.
- `lotes.client_lote_id` es único en toda la base porque identifica un envío: repetirlo devuelve el lote original con su `lote_id` y nunca fusiona ni añade ítems. `lote_items.client_item_id` es único solo dentro de su lote, para que una tanda cancelada pueda reenviarse con los mismos identificadores.
- `captura_feedback.resultado = 'derivado'` marca un pendiente de triage: la pieza se resuelve después, sin identidad falsa y sin que el flujo termine en un callejón.
- `invitaciones` y `sesiones_dispositivos` viven en Postgres; el token se guarda como hash y nunca en claro. Revocar marca `revocada_en` y la sesión deja de valer en la siguiente petición.
- `atributos` se normaliza (claves en minúsculas, sin espacios, números canónicos); el índice único parcial impide dos variantes activas idénticas y permite varios borradores con `{}`.
- El precio vive en el SKU y no se hereda.
- `producto_ediciones` y `sku_ediciones` guardan cada cambio con `origen` y `creado_en`; editar atributos no toca vectores, fotos ni stock.
- `sku_estado_historial` guarda cada cambio de `estado_catalogo` de un SKU con su `origen` (`alta`, `promocion`, `archivo`, `purga`, `merge`): las tablas de ediciones guardan campos, esta guarda estado.
- Cada `lote_item` se procesa en su propia transacción; `lotes.estado` termina en `COMPLETADO`, `PARCIAL`, `FALLIDO` o `CANCELADO`.
- Un `lote_item` en `PROCESANDO` más viejo que `WORKER_LEASE_SEG` vuelve a `PENDIENTE` con `intentos + 1`.
- `capturas` se escribe una vez, al resolverse la captura; después solo el barrido de retención la toca. Un drill-down no la muta: escribe en `captura_drilldowns` con su `parametros_version`.
- Los lotes cerrados se purgan a `LOTE_RETENCION_DIAS`; las `capturas` y los `movimientos` se conservan.
- El pixel de una captura es temporal: pasado `CAPTURA_RETENCION_DIAS` se borra el objeto de `tmp/`, `capturas.foto_id` queda en `NULL` y la fila se conserva con `medios_retirados_en`. La regla no exime pendientes: uno viejo se revisa por su metadata, no por su foto.
- `fotos` es el **único cuaderno de imágenes** y ningún dueño guarda nombres de archivo. Una foto nace en `tmp/` con `permanente = false`; cuando se convierte en evidencia de catálogo se copia a `catalogo/` y pasa a `permanente = true`. Desde entonces el limpiador no la mira nunca.
- `ubicacion_fotos` ata una foto a una ubicación con un tipo (`fachada`, `estante`, `detalle`, `otra`): una foto puede describir el lugar y no solo la pieza, y sigue siendo una fila de `fotos` con su estantería.
- Existe siempre la categoría `por-definir` con `es_default = true`.
- Ciclo de vida: `activo` → `agotado` a los 60 días → `purgado`; la purga borra referencias de nivel SKU y objetos R2, conserva catálogo y auditoría, y no toca las referencias de nivel producto.
- `autoguardados` es solo el formulario de alta guardado, compartido entre la app y `/admin`: guarda `payload` y `foto_ids` y no participa en identificación ni en stock.
- `configuracion` es clave/valor y es donde vive el estado que no es catálogo ni auditoría: el nivel de experiencia vigente y las cifras de promoción P1, que son datos y no constantes de código.
- `nivel_experiencia_historial` guarda cada cambio de nivel con `nivel_anterior`, `nivel_nuevo`, `origen` y `rol`; el preset de sesión no mueve el nivel persistente y por eso no deja rastro aquí.
- `nivel_actividad` acumula los contadores que disparan la promoción P1 —altas, capturas y consultas— más un contador de correcciones reservado.
- Los metadatos EXIF/XMP/IPTC se eliminan antes de guardar en R2 o enviar a visión.
- La vista `stock_sku` se define en `01`.

## 9. Superficie de API

Todo bajo `/api/v1`, salvo salud y `GET /files/:token`. Esa ruta existe solo en desarrollo local con `R2_MODE=fake` y con `R2_MODE=live` no se monta: responde `404`. Los errores devuelven `code` estable y `request_id`.

| Grupo | Rutas |
|---|---|
| Salud | `GET /health`, `GET /health/db`, `GET /health/vision`, `GET /health/model-pair` |
| Sesión | `POST /auth/enrolar` con token de invitación, `POST /auth/elevar`, `POST /auth/salir`, `GET /auth/sesion`; elevadas: `POST /auth/invitaciones`, `GET /auth/dispositivos`, `DELETE /auth/dispositivos/:id` |
| Capturas | `POST /capturas` multipart, `POST /capturas/:id/drilldown`, `GET /capturas`, `POST /capturas/:id/feedback` |
| Fotos | `POST /fotos`, `GET /files/:token` solo en `R2_MODE=fake` |
| Catálogo modelo | `GET /productos`, `GET /productos/:id`, `POST /productos`, `POST /productos/borrador`, `PATCH /productos/:id`, `POST /productos/:id/skus`, `POST /productos/:id/merge`, `POST /productos/:id/archivar`, `POST /productos/:id/reactivar` |
| Catálogo variante | `GET /skus`, `GET /skus/:id`, `POST /skus`, `PATCH /skus/:id`, `POST /skus/:id/promover`, `POST /skus/:id/archivar` |
| Stock | `POST /movimientos` |
| Catálogos | `GET /categorias`, `GET /unidades`, `GET /ubicaciones` y sus altas |
| Experiencia | `GET /experience`, `PUT /experience`, `PUT /experience/preset`, `GET /experience/history`, `POST /experience/activity` |
| Autoguardado | `GET /autoguardados`, `POST /autoguardados`, `PATCH /autoguardados/:id`, `DELETE /autoguardados/:id` |
| Lotes | `POST /lotes` 202, `GET /lotes`, `GET /lotes/:id`, `GET /lotes/:id/items`, `GET /lotes/:id/eventos` SSE, `POST /lotes/:id/reintentar`, `POST /lotes/:id/cancelar` |
| Operación | `GET /metrics/latencies`, `POST /maintenance/purge` |

Reparto de edición:

- `PATCH /productos/:id` toca `nombre`, `descripcion`, `categoria_id`.
- `PATCH /skus/:id` toca `precio`, `costo_referencia`, `atributos`, `unidad_id` solo con stock 0 y `color_hex`; rechaza `foto_ids`, `codigo`, `producto_id` y cambios de vectores con `422 IDENTITY_IMMUTABLE`.
- `POST /skus/:id/promover` es la única vía de promoción, exige sesión sin elevación y funciona igual dentro de un lote; si el padre está en `BORRADOR`, la misma transacción lo promueve.
- `POST /skus/:id/archivar` retira sin borrar y avisa si el stock no es 0.
- `POST /productos/:id/merge` reasigna SKUs, conserva referencias de nivel SKU, deja una de nivel modelo si no había ninguna y borra padres vacíos; exige `ADMIN_PIN`.
- `POST /productos/:id/archivar` retira el producto y arrastra en la misma transacción sus SKU `ACTIVO` a `ARCHIVADO`; `POST /productos/:id/reactivar` lo devuelve a `ACTIVO` sin reactivar sus variantes. Ambas exigen elevación y dejan fila en `producto_ediciones`. Promover o crear una variante bajo un producto `ARCHIVADO` responde `409 PRODUCTO_ARCHIVADO`: reactivar el padre es una decisión de catálogo y va por su propio verbo.

Contrato `POST /capturas`: multipart con `photo`, `client_captura_id` y `categoria_id` opcional. Respuesta con `decision`, `motivo`, `salida`, `presentacion_version`, `candidatos` ordenados con `nivel` (`SKU` | `PRODUCTO` | `CATEGORIA`), `score`, `delta_e` y `producto_id` cuando aplique, más `metricas`, `flags` de capacidad y `captura_id`. El vector nunca sale al cliente.

`metricas` es un objeto de forma fija e **idéntica para todos los niveles**: `s1` y `gap` (parecido del mejor candidato y ventaja sobre el segundo), `std` y `range` (dispersión del vecindario) y `parametros_version`. Se guarda completa en `capturas.metricas` y se devuelve redondeada a 4 decimales; la copia de la base conserva la precisión del cálculo. `flags` es una lista cerrada de **negaciones**, `puede_lote` y `puede_catalogo`, calculadas en servidor: lo que siempre está disponible no lleva bandera. El nivel no recorta `metricas`; solo cambia `flags` y la presentación versionada.

La petición no lleva `modo` ni ninguna intención del cliente: una captura es siempre evidencia de identificación y su presentación se deriva solo de `salida` y `presentacion_version`. El alta tiene una única puerta, la salida `ALTA_MANUAL` de esa respuesta; una intención de alta que el cliente guarde para su interfaz no viaja al servidor ni en la petición síncrona ni en los ítems de un lote de capturas.

Contrato `POST /capturas/:id/feedback`: acepta `correcto`, `incorrecto`, `alta_nueva` y `derivado`. El último deja la captura pendiente de triage y nunca crea identidad.

Contrato `POST /productos` y `POST /skus`: si la pieza queda completa responden `201` con `estado_catalogo = 'ACTIVO'`; si falta algo responden `201` con `estado_catalogo = 'BORRADOR'` y `faltantes` con las claves pendientes (`fotos`, `codigo`, `precio`, `color_hex`, `color_lab`, `unidad`, `categoria`). `color_lab` no se teclea: aparece pendiente mientras ninguna referencia tenga color medido y se llena al crear la primera. `faltantes` vacío es la única condición para promover; promover con `faltantes` no vacío responde `422`.

Contrato `POST /productos/borrador`: recibe exactamente el mismo cuerpo que `POST /productos` y responde `201` con `estado_catalogo = 'BORRADOR'` aunque `faltantes` esté vacío, porque la promoción automática queda desactivada. Es la puerta del alta directa y la única forma de guardar una pieza completa sin publicarla; promoverla después va por `POST /skus/:id/promover`. No aplica a variantes, que siguen naciendo `BORRADOR` cuando les falta algo.

Contrato `POST /lotes`: JSON con `tipo` (`capturas` | `efectos`), `client_lote_id`, `confirmado_en` obligatorio para `efectos`, `lote_origen_id` opcional e `items[]` con `client_item_id` y payload ya subido (`foto_id` para capturas; `captura_id` + verbo + cantidad o `producto_id` + `foto_id` para efectos). Responde `202` con `lote_id`, `estado` y `total`. No recibe binarios. La operación viaja en `payload.operacion` (`movimiento`, `alta_rapida`, `promover`, `archivar`, `feedback`). Un ítem que no cuadra falla con `409` y el lote queda `PARCIAL`.

Los códigos de lote son una **lista cerrada**: la base valida la forma (`lote_items.error_code` solo admite `^[A-Z][A-Z_]*$`) y `shared` valida la pertenencia y guarda cuál reintenta.

| Al encolar, sin crear filas | HTTP |
|---|---|
| `NIVEL_INSUFICIENTE` | 403 |
| `OPERACION_NO_PERMITIDA` | 403 |
| `LOTE_NO_CONFIRMADO` | 422 |
| `LOTE_DEMASIADO_GRANDE` | 422 |

| Por ítem, con `estado = ERROR` y lote `PARCIAL` | Reintenta |
|---|---|
| `SKU_NO_ACTIVO` | no |
| `STOCK_INSUFICIENTE` | no |
| `FALTANTES_PENDIENTES` | no |
| `REFERENCIA_INEXISTENTE` | no |
| `IMAGEN_INVALIDA` | no |
| `VISION_NO_DISPONIBLE` | sí |
| `BLOQUEO_TRANSITORIO` | sí |

Un error terminal no se reintenta aunque queden `intentos`. `OMITIDO` se reserva para dos causas nombradas: lote cancelado antes de llegar al ítem, y replay idempotente de un `client_item_id` ya aplicado, que nunca es `ERROR`.

Las imágenes son binarios con **un solo cuaderno**: `POST /fotos` y el multipart de `POST /capturas` escriben ambos una fila de `fotos` con `permanente = false` bajo `tmp/`, y solo se copian a `catalogo/` —pasando a `permanente = true`— cuando se convierten en referencia de catálogo. Ningún dueño guarda nombres de archivo: la captura, la referencia y el movimiento apuntan con `foto_id`.

Las variables de entorno por ambiente están en [`03-operacion.md`](03-operacion.md).

## 10. Glosario

Criterio de nomenclatura: si un concepto ya tiene una palabra española en uso dentro de estos cuatro documentos, se usa esa palabra; si no existe, o si el término nombra un papel técnico del protocolo, se conserva el préstamo (como `feedback`, `payload`, `token` o el prefijo `client_`). Es un lineamiento de vocabulario y no una regla verificable, y cualquier duda nueva se resuelve con esta misma lista.

| Término | Significado |
|---|---|
| PWA | aplicación web progresiva instalable |
| SSE | Server-Sent Events, transporte unidireccional de progreso |
| DDL | Data Definition Language, el esquema SQL de `01` |
| HNSW | índice de vecino más cercano aproximado sobre `pgvector` |
| CIEDE2000 | métrica de diferencia de color; mide el veto por color |
| CIELAB | espacio de color de `color_lab` |
| medoid | color representativo de un SKU: el de su referencia activa más cercana a todas las demás; se recalcula al crear o desactivar referencias |
| ONNX | formato de modelos de visión |
| BEN2 | modelo de segmentación |
| DINOv3 | modelo de embedding visual |
| R2 | almacenamiento de objetos compatible S3 |
| UUID | identificador único |
| JSONB | tipo JSON binario de Postgres |
| `salida` | forma concreta que se muestra al operador: `E0_V`, `E0_M`, `E1`, `CATEGORIAS` o `ALTA_MANUAL` |
| `motivo` | diagnóstico de máquina que explica por qué se llegó a esa `salida` |
| `presentacion_version` | versión de la regla que traduce `motivo` en `salida` |
| `faltantes` | claves que impiden que un borrador esté completo; vacío significa promovible |
| `metricas` | diagnóstico de la captura (`s1`, `gap`, `std`, `range`), idéntico para todos los niveles y guardado completo en la base |
| `flags` | lista cerrada de negaciones calculadas en servidor: `puede_lote` y `puede_catalogo`; lo que siempre está disponible no lleva bandera |
| `error_code` | código estable de un ítem de lote: lista cerrada en `shared` con mapa de reintento; terminal no se reintenta y `OMITIDO` cubre cancelación y replay |
| Bandeja | cola local de fotos en IndexedDB con tope `LOTE_MAX_ITEMS`; nunca se vacía sola y libera la foto cuando su ítem queda `OK` u `OMITIDO`. Solo existe con `puede_lote` verdadero. Es el único objeto que se llama Bandeja |
| `BORRADOR` | estado de catálogo de un producto o SKU que existe, se completa y no se busca; nunca significa producto inexistente |
| alta incompleta | el `201` con `estado_catalogo = 'BORRADOR'` y `faltantes`; es el resultado de un alta, no un estado ni un objeto aparte |
| autoguardado | formulario de alta en curso, guardado en `autoguardados` con `payload` y `foto_ids`; no participa en identificación ni stock y puede no convertirse en alta |
| borradores de catálogo | lista de SKU en `BORRADOR` que la app y `/admin` permiten completar; no es la Bandeja ni el autoguardado |
| catálogos operativos | `categorias` y `ubicaciones`: nacen del uso, se crean al clasificar y al guardar, y su alta va con la sesión de dispositivo |
| catálogo de unidades | `unidades`: define cómo se cuenta el stock, es configuración y su alta exige sesión elevada |
| `tmp/` y `catalogo/` | las dos estanterías de R2: `tmp/` es temporal y solo el barrido puede tocarlo, `catalogo/` es evidencia permanente y nunca se barre |
| graduación | copia de una foto de `tmp/` a `catalogo/` cuando pasa a ser referencia de catálogo; la misma fila de `fotos` cambia de estantería y de marca |
| `NIVEL_INSUFICIENTE` | código estable que informa un bloqueo por nivel de experiencia, distinto de un `403` de credencial |
| pendiente de triage | captura marcada con `derivado` que la administración resuelve después; no es una identidad |
| medios retirados | estado de una captura cuyos objetos se borraron por retención; la fila y su metadata siguen existiendo |
| invitación | token de un solo uso, en el fragmento de un enlace, que enrola un aparato |
| sesión de dispositivo | cookie `HttpOnly` de un año que identifica un aparato y que se puede revocar |
| elevación | permiso de 15 minutos sobre la sesión, otorgado al escribir `ADMIN_PIN` |
| `rol` | cuál de los dos accesos ejerció un cambio: `operador`, `administracion` o `sistema`; nombra roles, no cuentas, porque el aparato es la credencial |
| `credencial` | con qué credencial se encoló un lote: `dispositivo` o `elevada`; la elevación es estado de la misma sesión, no otra cookie |
| `verify:fast` | gate local sin red |
| `verify:full` | gate contra servicios de `dev` |
| `verify:smoke` | gate de producción de solo lectura |

Estados:

- `estado_catalogo`: `BORRADOR` → `ACTIVO` → `ARCHIVADO`.
- `estado_ciclo_vida`: `activo` → `agotado` → `purgado`.
- `lotes.estado`: `PENDIENTE`, `PROCESANDO`, `COMPLETADO`, `PARCIAL`, `FALLIDO`, `CANCELADO`.
- `lote_items.estado`: `PENDIENTE`, `PROCESANDO`, `OK`, `ERROR`, `OMITIDO`.
- `decision`: `PRODUCTOS`, `CATEGORIAS`, `ALTA_MANUAL`.
- `salida`: `E0_V`, `E0_M`, `E1`, `CATEGORIAS`, `ALTA_MANUAL`.
- `nivel` de candidato: `SKU`, `PRODUCTO`, `CATEGORIA`.
- `captura_feedback.resultado`: `correcto`, `incorrecto`, `alta_nueva`, `derivado`.
- nivel de experiencia: `principiante`, `intermedio`, `avanzado`.
- rol: `operador`, `administracion`, `sistema`.
