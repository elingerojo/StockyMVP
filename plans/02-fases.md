---
document: MVP StockyApp — plan de fases
role: orden de construcción con gate y criterios de aceptación por fase
language: es
updated: 2026-12-04
depends_on: 00-referencia.md, 01-esquema-ddl.md
---

# 02 — Plan de fases

Doce fases en orden estricto: de F0 a F10, con F6.5 intercalada entre F6 y F7. Cada fase deja el repositorio en verde y declara su **gate de corte**. Si una fase no cumple su criterio, se reduce el alcance de la fase, nunca el criterio. Los gates y sus comandos están en [`03-operacion.md`](03-operacion.md).

## F0 — Esqueleto y aprovisionamiento de `dev`

**Gate:** `verify:fast`

Entregables:

- `package.json` raíz con los workspaces npm `shared`, `backend` y `frontend`, y `engines.node >= 24`. `vision` **no** es un workspace npm: es el servicio Python 3.12 + FastAPI de [`00-referencia.md`](00-referencia.md) §5, con su propio `requirements.txt` y `uvicorn app.main:app --host 0.0.0.0 --port $PORT`.
- `tsconfig.json` por paquete TypeScript; Node 24 ejecuta TypeScript con type stripping. `vision` se tipa y verifica con `pytest`, nunca con `tsc`.
- Scripts raíz: `dev`, `build`, `typecheck`, `test`, `e2e`, `migrate`, `purge`, `worker`, `verify:fast`, `verify:full`, `verify:smoke`, `verify:connectivity`; y `vision:dev` / `vision:test` para el servicio Python.
- `.env.example`, `.env.example.api`, `.env.example.frontend`, `.env.example.vision` con placeholders y la matriz de [`03-operacion.md`](03-operacion.md).
- `.gitignore` que excluya `.env*`, `.data/`, `node_modules`, dist y artefactos de Playwright.
- Repositorio local creado con `git init` y un primer commit que ya incluye el `.gitignore`, antes de escribir el primer archivo de código: ni `.env*` ni `.data/` entran nunca al historial. Ese commit se sube a un repositorio privado de GitHub en la rama `main`, y esa rama es la única que despliega: Railway y Cloudflare se conectan a ella.
- `shared` con tipos base y `colors.ts`; solo tipos, esquemas y constantes puras, sin acceso a base de datos.
- `backend` con `GET /health` que responde 200.
- Aprovisionamiento de `dev`: rama Neon `dev`, servicios Railway `api` (Node), `worker` (Node, consumidor de colas) y `vision` (Python + `uvicorn`), prefijo R2 `dev/`, preview de Cloudflare, variables y conectividad (ver [`03-operacion.md`](03-operacion.md)). En F0 el `worker` solo arranca, informa y sale con código 0: el consumo `SKIP LOCKED` llega en F6.5, y hasta entonces el servicio no cuesta nada porque un exit 0 con `ON_FAILURE` no se reinicia.
- Cloudflare se crea a mano en esta fase: Worker que sirve los assets del build y `API_ORIGIN` al `api` de `dev`. El ejemplo de configuración está en [`03-operacion.md`](03-operacion.md) §4.1. La regla de borde `Bypass` para `/api/*` **no** entra aquí: es una Cache Rule y necesita una zona, y en `*.workers.dev` no hay ninguna. Vive en F9.
- Script de conectividad que comprueba salud de `api`, `vision` y `db` de `dev`. Es `npm run verify:connectivity [-- --origin URL]`, solo lectura: `GET /health` prueba que `api` responde, `GET /health/db` ejecuta un `SELECT 1` real contra Neon, y `GET /health/vision` es el único camino que cruza la red privada porque `vision` no tiene dominio público. El veredicto de `vision` se apoya en el campo `reachable`, no en el código HTTP: `vision` contesta 503 en `/ready` hasta que F3 cargue los pesos, y eso es `not_ready`, no un enlace roto.

Aceptación:

1. `npm install` en un clon limpio no requiere pasos manuales.
2. `npm run typecheck` pasa en los tres paquetes TypeScript (`shared`, `backend`, `frontend`); `vision` queda fuera porque es Python y su verificación es `pytest`.
3. `npm run dev` levanta API en 3000 y web en 4200; `GET /health` responde 200. `vision` arranca aparte con `npm run vision:dev` (`uvicorn` en 8000) y su `GET /health` responde 200.
4. Existen los scripts `verify:fast`, `verify:full` y `verify:smoke`; `verify:fast` falla si typecheck falla.
5. Ningún paquete importa un ORM ni un query builder; zod solo valida contratos.
6. `dev` queda aprovisionado y `npm run verify:connectivity -- --origin <api de dev>` termina con código 0: `api` y `db` responden 200 y `vision` consta alcanzable. La disponibilidad de los modelos de `vision` no se exige aquí: llega en F3.
7. `git log` muestra el commit inicial, `git remote -v` apunta al repositorio privado de GitHub y la rama es `main`; el árbol queda limpio después de `verify:fast` y ningún archivo `.env*` ni de `.data/` está versionado.

## F1 — Datos y contratos

**Gate:** `verify:fast` + `verify:full`

Entregables:

- Aplicar [`01-esquema-ddl.md`](01-esquema-ddl.md) como línea base única `sql/migrations/001_baseline_v2.sql`.
- `npm run migrate` idempotente, sin tabla de seguimiento.
- Repositorios `CandidateRepository`, `InventoryRepository` y `FakeInventoryRepository`.
- Middleware de sesión: cookie `__Host-sesion`, elevación como estado de la fila, invitación de un solo uso con consumo atómico y revocación.
- Rutas `POST /auth/invitaciones`, `POST /auth/enrolar`, `POST /auth/elevar`, `POST /auth/salir`, `GET /auth/sesion` y `DELETE /auth/dispositivos/:id`.
- Allowlist del middleware que refleja la matriz de [`00-referencia.md`](00-referencia.md) §3 grupo por grupo: Salud y `POST /auth/enrolar` quedan fuera del requisito de sesión, y cada grupo de la superficie declara su columna.
- Esquemas zod en `shared`, consumidos por backend y frontend.

Aceptación:

1. `npm run migrate` dos veces seguidas no falla ni duplica.
2. `SELECT * FROM stock_sku` existe, une `skus` con `productos` y devuelve 0 filas.
3. El esquema creado coincide con [`01-esquema-ddl.md`](01-esquema-ddl.md): `halfvec(768)`, HNSW `halfvec_ip_ops` y la tolerancia de norma.
4. Un test unitario verifica que un movimiento que dejaría stock negativo se rechaza.
5. `shared` exporta los tipos y esquemas zod usados por routers y frontend.
6. Cambiar un campo de un esquema en `shared` rompe `npm run typecheck` en `backend` y en `frontend` a la vez.
7. Insertar un `sku` en `ACTIVO` sin `codigo`, `precio`, `color_hex` o `color_lab` falla por `CHECK`; en `BORRADOR` con los cuatro en `NULL` se acepta.
8. Dos `sku` en `ACTIVO` con los mismos `atributos` bajo un producto se rechazan; dos en `BORRADOR` con `{}` se aceptan.
9. Una fila de `referencias_visuales` con dos niveles de dueño, o con ninguno, se rechaza.
10. `verify:full` aplica la línea base en Neon `dev` y falla rápido si faltan credenciales de `dev`.
11. Una invitación se canjea una sola vez: el segundo intento responde 401 y dos pestañas simultáneas producen una sola sesión.
12. `POST /auth/enrolar` responde con `Set-Cookie` que incluye `HttpOnly`, `Secure`, `SameSite=Lax` y `Path=/`, y el token no aparece en el cuerpo.
13. Sin elevación, una ruta de administración responde `403`; tras `POST /auth/elevar` responde `200` mientras no venza, y `DELETE /auth/dispositivos/:id` corta esa sesión en la siguiente petición.
14. Un test recorre la matriz de `00` §3 grupo por grupo: `/health` responde 200 sin cookie, una ruta de dispositivo sin cookie responde 401, y `POST /auth/enrolar` sin token de invitación responde 401.

## F2 — Identificación con visión simulada

**Gate:** `verify:fast` + `verify:full`

Entregables:

- `POST /capturas`, `POST /capturas/:id/drilldown`, `GET /capturas`, `POST /capturas/:id/feedback`.
- `VisionClient` con modo `fake` determinista: embedding de 768 dimensiones y color CIELAB estables.
- Motor de decisión con `ALTA_MANUAL`, `PRODUCTOS`, `CATEGORIAS` y motivos `cold_start`, `sin_evidencia`, `coincidencia_variante`, `coincidencia_modelo`, `empate_visual`, `zona_gris`, `candidatos_debiles`, `color_incompatible`, `nivel_categoria`.
- Cascada de [`00-referencia.md`](00-referencia.md) §1.2 en el orden escrito: el primer disparo fija `motivo`, `decision` y `salida`. El reparto es `ALTA_MANUAL` 3, `E0_V` 1, `E0_M` 2, `E1` 2, `CATEGORIAS` 1.
- Filtro de universo: solo SKUs `ACTIVO` con referencias `activo = true` y el `modelo_vision_id` del par activo; un `BORRADOR` o `ARCHIVADO` nunca entra en `candidatos` ni puede ganar.
- `salida` y `presentacion_version` viajan en la respuesta y quedan en la fila de `capturas`; `metricas` se guarda completa y se devuelve redondeada a 4 decimales; `flags` es la lista cerrada de negaciones `puede_lote` y `puede_catalogo`, calculada en servidor.
- Cada candidato viaja con su `nivel` (`SKU`, `PRODUCTO`, `CATEGORIA`) y su `producto_id`; top de cada nivel por separado.
- Puntaje forma + color con CIEDE2000, `TOP_K = 12` y veto por `DELTA_E_VETO` contra `skus.color_lab`; consulta con el tipo y cast de `01`, embedding normalizado L2.
- Escalera por nivel: `SKU` usa `sE0`/`gapE0`, `PRODUCTO` usa `sGris`, `CATEGORIA` usa `sMin`; `TOP_VECINOS_POR_NIVEL = 5`.
- `backend/src/decision/parameters.ts` con los parámetros heredados (`version: 4`) y test de regresión.
- Drill-down sobre la captura persistida: reutiliza `embedding` y `color_lab`, aplica parámetros vigentes y escribe en `captura_drilldowns` con su `parametros_version`.
- Pantalla de resultado conmutada por `salida`: E0-V con cantidad, E0-M con variantes y `Crear variante`, E1 con galería, CATEGORIAS con botones, ALTA_MANUAL con la categoría sugerida precargada.

Aceptación:

1. Base vacía implica `ALTA_MANUAL` con motivo `cold_start`.
2. Un catálogo sintético con empate visual devuelve `CATEGORIAS`; el drill-down repite la búsqueda sin resubir la foto y registra el `parametros_version` vigente.
3. Con dos SKUs de igual forma y distinto color, el incompatible se descarta y la respuesta sube a `PRODUCTO` con `Crear variante`.
4. La respuesta nunca incluye el vector.
5. Unitarias de CIEDE2000, puntaje y decisión en verde con la tolerancia de 1e-3 de `01`.
6. Los valores son `wForma 0.75`, `wColor 0.25`, `deltaEMax 20`, `deltaEVeto 12`, `topK 12`, `sMin 0.60`, `sE0 0.90`, `gapE0 0.10`, `stdEmpate 0.02`, `rangeEmpate 0.05`, `sGris 0.70`.
7. Cambiar cualquiera de esos valores sin subir `version` rompe el test de regresión.
8. Un candidato `SKU` por debajo de `sE0` no se auto-selecciona; un producto por encima de `sGris` se propone como modelo.
9. Una segunda captura del mismo SKU devuelve `PRODUCTOS` con `nivel = SKU` primero y `delta_e` en tolerancia.
10. Una captura que solo se parece a una categoría devuelve `decision = ALTA_MANUAL`, `salida = ALTA_MANUAL` y la categoría sugerida en `candidatos[]` con `nivel = CATEGORIA`, lista para precargar el alta.
11. Dos variantes del mismo padre con `gap` corto devuelven `E0_M` con la lista de variantes como decisión; dos productos distintos con `gap` corto no devuelven `E0_M`.
12. Un SKU en `BORRADOR` o `ARCHIVADO` nunca aparece en `candidatos`, aunque tenga vector y supere `sE0`.
13. `salida` y `presentacion_version` quedan en la fila de `capturas` y coinciden con lo devuelto al cliente.
14. Dos capturas idénticas hechas con niveles `principiante` e `intermedio` devuelven `metricas` con las mismas claves y los mismos valores; `capturas.metricas` guarda el objeto completo y la respuesta lo trae redondeado a 4 decimales. `flags` solo contiene `puede_lote` y `puede_catalogo`, y `puede_lote` es falso en `principiante`.

## F3 — Visión real y gobernanza del par de modelos

**Gate:** `verify:full`

Entregables:

- Servicio `vision` FastAPI con `lifespan` que carga los modelos una sola vez.
- Segmentación BEN2 y embedding DINOv3 ViT-B/16 768d normalizado L2; fondo `#808080` en el recorte.
- Firma de color CIELAB y calidad (Laplaciano + brillo) con rechazo temprano.
- `POST /internal/embed` con contrato JSON fijo y errores `IMAGE_INVALID` y `VISION_NOT_READY`.
- `GET /health` y `/ready` (503 hasta cargar); `vision` no publica superficie.
- `api` publica `GET /health/model-pair`: compara la fila activa de `modelos_vision` con `/ready` de `vision`.
- Backends `heuristic` y `dev` para pruebas sin pesos.
- Empaquetado de visión según [`03-operacion.md`](03-operacion.md): comando, contenedor, healthcheck y descarga de pesos con verificación.
- Al cierre de F3, un paso explícito cambia `dev` a `onnx` con pesos reales; desde entonces `verify:full` ejerce el contrato ONNX.
- Script de solo lectura que compara `s1`, `gap` y `delta_e` por nivel contra la decisión global anterior e informa corrimientos.

Aceptación:

1. Sin pesos, `heuristic` y `dev` producen el mismo contrato JSON que `onnx`.
2. Con el par desalineado, la captura responde 503 y el log registra `request_id`.
3. Una foto borrosa o subexpuesta se rechaza antes de llamar al worker.
4. `/health/vision` devuelve 503 mientras `/ready` responde 503, y 200 cuando carga.
5. `metrics/latencies` permite contar inferencias por día sin cuota configurada.
6. La comparación de distribuciones no escribe en la base ni cambia parámetros.
7. Al cierre de F3, `dev` arranca con `onnx` y pesos verificados por checksum; `verify:full` pasa ejerciendo el contrato ONNX.

## F4 — Alta, fotos y almacenamiento

**Gate:** `verify:full`

Entregables:

- `POST /fotos` (original, miniatura y recorte) que escribe una fila de `fotos` con `permanente = false` bajo `tmp/`, y `GET /files/:token` en modo `fake`, con un token opaco emitido por respuesta: no expone `fotos.id` ni claves de R2 y evita que el navegador sirva del caché un pixel ya retirado. Con `R2_MODE=live` la ruta no se monta y responde `404`.
- `ObjectStorage` con `live` (R2 con URLs firmadas) y `fake` (mapa en memoria); las claves siguen `(dev/)?tmp/…` o `(dev/)?catalogo/…`, y la graduación copia el objeto a `catalogo/` y actualiza la misma fila a `permanente = true`.
- `POST /productos` y `POST /skus` transaccionales: validan fotos y ubicaciones, calculan vector por foto, guardan recortes y crean `producto` con primer `sku` en stock 0. `POST /productos/:id/skus` añade variante. Responden `201` con `estado_catalogo` y `faltantes`.
- Función pura de completitud en `shared`: la misma calcula `faltantes` en el alta y valida la promoción.
- Cada foto del alta escribe una referencia visual con su vista, su `color_lab` y el `modelo_vision_id` activo, graduando su `foto` a `permanente = true`; no se escribe automáticamente ninguna de nivel producto.
- La misma transacción recalcula `skus.color_lab` como el medoid de las referencias activas del SKU, al crear o desactivar una referencia; es el único camino que escribe ese vector.
- Alta con categoría y ubicación existentes o nuevas, ambas con la sesión de dispositivo; la categoría default `por-definir` sigue disponible. La unidad no se crea desde el alta: su catálogo es elevado.
- Alta rápida desde bodega: `producto` y `sku` en `BORRADOR` con una foto, sin precio ni código. Es el caso normal de un alta incompleta, no una excepción.
- Puerta de borradores `POST /productos/borrador`: mismo contrato que el alta con la promoción desactivada, para guardar una pieza completa sin publicarla.
- Pantalla de alta que crece en pasos: dos fotos, ubicaciones, precio y costo de referencia, mostrando `faltantes` como pendientes y permitiendo guardar incompleta.
- Alta directa sin identificación: pantalla de una sola columna con fotos opcionales en dos casilleros, categoría libre y dos botones independientes (alta activa solo con la forma completa, borradores con cualquier dato), que se limpia en el lugar y confirma con un toast.

Aceptación:

1. Alta con dos fotos y todos los campos crea `producto` y `sku` en `ACTIVO` con `faltantes` vacío, stock 0 y sin fila en `movimientos`.
2. `POST /skus` con una sola foto devuelve `201` con `estado_catalogo = 'BORRADOR'` y `faltantes = ['fotos']`.
3. Los binarios guardados no contienen EXIF.
4. Un fallo del almacenamiento no deja producto, sku, foto ni referencia huérfanos.
5. Cada referencia visual queda con el `modelo_vision_id` activo y su vector normalizado dentro de la tolerancia de `01`.
6. El alta rápida deja `estado_catalogo = 'BORRADOR'` con `faltantes` no vacío; ninguna captura posterior devuelve ese SKU como candidato mientras siga en borrador.
7. Dos altas con los mismos atributos bajo el mismo producto se rechazan si están `ACTIVO` y se aceptan si están `BORRADOR`.
8. `verify:full` escribe objetos bajo el prefijo `dev/` y no toca el bucket de producción.
9. Un alta con una sola imagen responde `201` con `faltantes = ['fotos']`; el borrador admite una segunda imagen y el conteo se refleja en `faltantes`.
10. Promover con `faltantes` no vacío responde `422`; con `faltantes` vacío deja `ACTIVO` con stock 0 y sin fila en `movimientos`.
11. Toda referencia visual del alta guarda su `color_lab`; al añadir o desactivar una referencia, `skus.color_lab` pasa a ser el medoid del conjunto activo y no el color de una sola foto.
12. Un `SKU` `ACTIVO` sin `color_lab` es rechazado por el `CHECK` de `01`, y `faltantes` lo reporta como pendiente mientras ninguna referencia tenga color medido.
13. Una foto subida por `POST /fotos` nace en `tmp/` con `permanente = false`; al usarse en un alta se copia a `catalogo/` y la misma fila pasa a `permanente = true`; un `INSERT` con `permanente = true` y clave bajo `tmp/` es rechazado por el `CHECK`.

## F5 — Libro de stock, consulta y edición ligera

**Gate:** `verify:full`

Entregables:

- `POST /movimientos` idempotente por `client_movimiento_id` con `entrada`, `venta`, `merma`, `devolucion` y `ajuste`; `409` si dejaría stock negativo o si el SKU no está `ACTIVO`.
- Cada movimiento guarda `precio_unitario_momento` y `costo_unitario_momento` como snapshot.
- Bloqueo de la fila del SKU dentro de la transacción; stock leído de `stock_sku`.
- `GET /skus` paginado con búsqueda, filtro por categoría del padre y por estado de catálogo y ciclo de vida.
- `GET /skus/:id` con stock, padre, atributos, ubicaciones, fotos, historial y capturas recientes.
- `PATCH /productos/:id` limitado a `nombre`, `descripcion`, `categoria_id`.
- `PATCH /skus/:id` limitado a `precio`, `costo_referencia`, `atributos`, `unidad_id` solo con stock 0 y `color_hex`; rechaza `foto_ids`, `codigo`, `producto_id` y vectores (embedding o `color_lab`) con `422 IDENTITY_IMMUTABLE` en un SKU `ACTIVO`. Un `BORRADOR` sí puede añadir imágenes y campos hasta quedar completo.
- Cada `PATCH` escribe `producto_ediciones` o `sku_ediciones` de forma transaccional.
- `POST /skus/:id/promover`, `POST /skus/:id/archivar`, `POST /productos/:id/merge`, `POST /productos/:id/archivar` y `POST /productos/:id/reactivar`.
- Archivar un producto arrastra en la misma transacción sus SKU `ACTIVO` a `ARCHIVADO`; reactivar lo devuelve a `ACTIVO` sin reactivar sus variantes. Un producto `ACTIVO` sin variantes sigue siendo candidato de nivel `PRODUCTO`.
- Pantalla de ficha con edición y pantalla de movimiento con verbos explícitos.

Aceptación:

1. Entrada de 1 sobre 0 deja 1; venta de 1 deja 0; venta de 1 desde 0 devuelve `409`.
2. Reenviar el mismo `client_movimiento_id` no cambia el stock.
3. Un movimiento sobre SKU `BORRADOR` o `ARCHIVADO` devuelve `409` y no escribe fila.
4. `PATCH /skus/:id` con precio y atributos devuelve 200, deja filas en `sku_ediciones` con antes y después, y no altera `referencias_visuales` ni `movimientos`.
5. `PATCH /productos/:id` con `categoria_id` devuelve 200, deja fila en `producto_ediciones` y se refleja en sus SKUs sin tocar atributos.
6. `PATCH` con `foto_ids` o `producto_id` devuelve `422 IDENTITY_IMMUTABLE` en un SKU `ACTIVO`; sobre un `BORRADOR`, añadir una imagen responde 200 y actualiza `faltantes`.
7. `PATCH` con `unidad_id` y stock distinto de cero devuelve 422.
8. Cambiar el precio no modifica `precio_unitario_momento` de movimientos anteriores.
9. `POST /productos/:id/merge` deja un solo padre, conserva las referencias visuales y no pierde stock.
10. La ficha muestra stock derivado e historial en orden descendente.
11. Archivar un producto deja sus SKUs en `ARCHIVADO` y ninguna variante activa bajo un padre inactivo; reactivarlo no reactiva sus variantes y una variante `ARCHIVADA` se reusa promoviéndola, no creando otra con el mismo `codigo`.

## F6 — Cola offline y Bandeja de fotos

**Gate:** `verify:fast` + `verify:full`

Entregables:

- Service Worker que cachea el shell y los assets críticos; la app abre sin red.
- Cola en IndexedDB con tres tipos: captura pendiente (`client_captura_id`), movimiento pendiente (`client_movimiento_id`) y foto de Bandeja (`client_item_id` + estado `capturada`/`en_lote`).
- Estado `pending` visible con contador y acción de descartar antes de sincronizar.
- Sincronización al recuperar red o foco: reintento con el mismo `client_*_id`, backoff simple, sin paralelismo por elemento.
- Reconciliación: `VALIDATION_ERROR` no se reintenta y se marca `failed`; `CONFLICT` pide decisión humana.
- Cupo de la Bandeja igual a `LOTE_MAX_ITEMS` desde `shared`, con antigüedad visible y descarte solo explícito con confirmación: la cola nunca se vacía sola.
- La Bandeja solo existe con `puede_lote` verdadero; con la bandera en falso la captura se resuelve de a una y, si el nivel baja con fotos dentro, se envían como capturas individuales sin descartar ninguna. Las pruebas de esta fase parten de `configuracion.nivel_experiencia = intermedio`, porque el seed es `principiante` y en ese nivel la Bandeja no se abre.

Aceptación:

1. Con red cortada, una captura y un movimiento se encolan y la app sigue navegable.
2. Al volver la red, se replican una sola vez; reenviar tres veces produce una captura y un movimiento en la base.
3. Un elemento `failed` es visible y descartable; no bloquea la cola.
4. La cola sobrevive a recargar la app y a cerrar el navegador.
5. Con la cuota local llena, el elemento más antiguo se descarta y se avisa.
6. Una foto de la Bandeja sobrevive a recargar, se selecciona en lote y se descarta antes de encolarse sin tocar el servidor.
7. El e2e offline corre dentro de `dev` con Neon `dev` y R2 `dev/`.

## F6.5 — Lotes, worker y SSE

**Gate:** `verify:full`

Entregables:

- La línea base de F1 ya incluye `lotes`, `lote_items` y `captura_drilldowns` según `01`.
- `POST /lotes` (202 con `lote_id`, `estado`, `total`), `GET /lotes`, `GET /lotes/:id`, `GET /lotes/:id/items`, `POST /lotes/:id/reintentar`, `POST /lotes/:id/cancelar`.
- `GET /lotes/:id/eventos` como `text/event-stream` con listener de `pg_notify`, latido por `SSE_HEARTBEAT_MS` y `GET /lotes/:id` de respaldo. Se autentica con la cookie de sesión y se consume con `EventSource` sin cabeceras: ningún secreto viaja en la URL.
- Proceso `worker` con `npm run worker`: `FOR UPDATE SKIP LOCKED`, un ítem por transacción, `WORKER_CONCURRENCY` 1–2, reintentos por `intentos`/`proximo_intento_en`, lease por `WORKER_LEASE_SEG` y verificación del par al arrancar.
- Lote `capturas`: produce filas en `capturas` con su decisión y no escribe movimientos ni cambia `estado_catalogo`.
- Lote `efectos` con `confirmado_en` y `lote_origen_id` validado: aplica movimientos, altas rápidas en `BORRADOR`, `promover`, `archivar` y `feedback`, con `409` por ítem cuando el SKU no está `ACTIVO`.
- Autorización al encolar: `POST /lotes` solo admite las operaciones de D13; un ítem fuera de ese conjunto se rechaza antes de crear filas. Las precondiciones del ítem siguen siendo lo único que produce `PARCIAL`.
- Lista cerrada de códigos de lote en `shared`, con su mapa de reintento: los siete de ítem y los cuatro de encolado de `00` §9. Un código terminal no se reintenta aunque queden `intentos`; `OMITIDO` cubre lote cancelado y replay idempotente.
- Bandeja en Angular: captura en ráfaga, selección múltiple, barra de acciones contextual, estado `capturada`/`en_lote`, antigüedad visible por foto.
- Tope de Bandeja igual a `LOTE_MAX_ITEMS` desde `shared`; al llegar al tope la acción principal es enviar; descarte explícito con confirmación; una foto se libera cuando su ítem queda `OK` u `OMITIDO` y se conserva cuando queda `ERROR`.
- Cola de revisión en Angular: decisión tentativa por ítem, confirmación explícita y generación del lote de efectos.
- Drill-down sobre captura persistida; escribe en `captura_drilldowns` sin gastar inferencia.

Aceptación:

1. Cinco fotos sin red quedan en la Bandeja; con red, un solo `POST /lotes` responde 202 y crea cinco `lote_items`.
2. Reenviar el mismo `client_lote_id` devuelve el mismo `lote_id` y no duplica ítems ni capturas; un segundo envío con el mismo `client_lote_id` pero contenido distinto devuelve el lote original y no añade ítems.
3. El cliente recibe progreso hasta `COMPLETADO` por SSE; con el stream cortado, `GET /lotes/:id` devuelve el mismo estado.
4. Un lote de capturas termina sin filas en `movimientos` y sin cambios de `estado_catalogo`.
5. Un lote de efectos con un ítem en `BORRADOR` termina `PARCIAL`, ese ítem con `409` y los demás aplicados.
6. El worker se reinicia a mitad de lote y retoma sin repetir ítems `OK` ni dejar `PROCESANDO` huérfanos más allá del lease.
7. El drill-down de una captura de ayer no gasta inferencia, deja fila en `captura_drilldowns` y no muta `capturas`.
8. Un lote de efectos con un ítem que dejaría stock negativo termina `PARCIAL`, ese ítem `ERROR` con `error_code = STOCK_INSUFICIENTE` y los demás aplicados; el ítem no se reintenta aunque queden `intentos`.
9. `POST /lotes` con más de `LOTE_MAX_ITEMS` devuelve `422` sin crear filas; el `lote_id` consultado desde otra sesión tras reiniciar API y worker devuelve el mismo progreso.
10. La verificación usa Neon `dev`, worker real con `SKIP LOCKED` y SSE real; nada se prueba contra producción.
11. Un lote de efectos con una operación fuera del conjunto de D13 responde `403` con `OPERACION_NO_PERMITIDA` y no crea `lote_items`; las precondiciones por ítem siguen dando `409` y `PARCIAL`.
12. `lote_items.error_code` rechaza un valor fuera de la forma `^[A-Z][A-Z_]*$`; un código que no esté en la lista de `shared` rompe la prueba de contrato; el replay del mismo `client_item_id` termina `OMITIDO` y nunca `ERROR`.
13. La Bandeja acepta como máximo `LOTE_MAX_ITEMS` fotos: al llegar al tope una captura nueva exige enviar o descartar, descartar pide confirmación, y ninguna foto desaparece sin acción del operador. Tras el lote, la foto del ítem `OK` se libera y la del ítem `ERROR` sigue en la bandeja.

## F7 — Auditoría, purga y métricas

**Gate:** `verify:full`

Entregables:

- `capturas` con Top-12 de `scores` etiquetados por `nivel`, `motivo`, latencias, `foto_id`, `parametros_version`, más feedback `correcto`/`incorrecto`/`alta_nueva`/`derivado`.
- Lista de `Pendientes` de triage: capturas con resultado `derivado`, con antigüedad, decisión original y la marca de medios retirados cuando el pixel ya no exista; resolverlas no reescribe la captura.
- Pantalla de auditoría con filtros y detalle.
- Ciclo de vida `activo` → `agotado` a los 60 días → `purgado` en la tarea nocturna, que borra referencias de nivel SKU y sus objetos de R2 y conserva catálogo, movimientos, capturas y ediciones.
- Purga de lotes cerrados a `LOTE_RETENCION_DIAS`, conservando capturas y movimientos.
- La purga no toca referencias de nivel producto.
- Barrido diario de `tmp/` a `CAPTURA_RETENCION_DIAS`, en este orden: sella la captura afectada en una sola sentencia —`foto_id` en `NULL` y `medios_retirados_en` escrito, porque el `CHECK` no admite el sello con `foto_id` vivo—, borra la fila de `fotos` y solo entonces borra el objeto de R2. El candidato se elige con `NOT EXISTS` contra `referencias_visuales` y `ubicacion_fotos`, cuyas llaves son `ON DELETE RESTRICT`; si aun así el borrado de la fila falla, conserva objeto y fila y lo anota en el log, porque el `RESTRICT` es red de seguridad y no camino normal.
- Revisión trimestral de huérfanos: objetos bajo `tmp/` sin fila en `fotos`, detectados por diferencia entre el listado por prefijo y la base. `catalogo/` no se lista nunca. El detector funciona porque el barrido borra la fila: una fila conservada con el objeto ya retirado es lo único que lo dejaría ciego.
- Un `autoguardado` que menciona un `foto_id` ya barrido no se corrompe: la app descarta los identificadores inexistentes al reabrir el formulario.
- Claves con fecha bajo cada estantería, del estilo `tmp/AAAA/MM/DD/<uuid>` y `catalogo/AAAA/MM/DD/<uuid>`, para que ambos barridos sean listados por prefijo y no cruces completos.
- El barrido admite modo informe: busca candidatos, verifica reglas y no actúa; la primera ejecución en `dev` corre así antes de borrar nada.
- `npm run purge` y `POST /maintenance/purge`.
- `GET /metrics/latencies` con p50/p95 por etapa y por ruta HTTP.

Aceptación:

1. Cada captura queda auditada con su decisión, el nivel de cada candidato y su `parametros_version`.
2. El feedback cambia el estado del registro sin alterar la decisión original.
3. Tras la purga, el SKU está `purgado`, sus referencias y objetos ya no existen, y su historial de movimientos y ediciones sí.
4. El producto padre conserva sus referencias tras purgar su último SKU agotado.
5. `metrics/latencies` devuelve las cinco etapas y no expone vectores ni binarios.
6. La purga se ejecuta contra Neon `dev` y los objetos borrados están bajo `dev/`.
7. Dejar una captura en `derivado` crea un pendiente que no crea producto, no escribe movimientos y aparece en `Pendientes` con su antigüedad; resolverlo no altera la decisión original.
8. Una captura de más de `CAPTURA_RETENCION_DIAS` conserva su fila, su decisión, su `motivo` y sus `scores`, con `foto_id` en `NULL` y `medios_retirados_en` escrito; el detalle de auditoría no responde 404 ni firma una URL inexistente.
9. La revisión trimestral borra un objeto huérfano de `tmp/` y no toca ninguna foto de `catalogo/`; una foto que pasó a `permanente` no la alcanza el barrido diario, y el `CHECK` de estantería rechaza cualquier fila cuya marca contradiga su prefijo.
10. El barrido corre primero en modo informe: informa candidatos sin borrar, y la ejecución que borra registra cuántos objetos retiró y cuántas filas conservó por estar en uso.

## F8 — Niveles de experiencia y administración

**Gate:** `verify:full`

Entregables:

- `GET`/`PUT /experience`, `PUT /experience/preset`, `GET /experience/history`, `POST /experience/activity`.
- Nivel persistente en `configuracion`, preset por `x-session-id`, nivel efectivo calculado.
- Promoción automática P1 con las cifras de `configuracion.nivel_promocion` (5 altas, 20 capturas, 20 consultas, amplitud 1), leídas de la tabla y no duplicadas como constantes de código; adelanto P5 con la misma regla de lectura.
- Flags aplicados en servidor: lotes (`POST /lotes`) desde `intermedio` y edición de inventario desde catálogo. Un bloqueo por nivel responde `NIVEL_INSUFICIENTE`.
- Borradores de catálogo en ambas superficies: la app del operador y `/admin` listan los SKU en `BORRADOR` del catálogo con su antigüedad y permiten completar, `promover` y `archivar`. No hay scoping por persona: el PIN es compartido.
- `fusionar` es la única acción de esa lista que queda en `/admin`.
- `autoguardados` guarda solo el formulario en curso: no es un borrador de catálogo y no participa en identificación ni stock.
- Shell `/admin` con `Nivel de experiencia`, `Catálogo`, `Inventario` y `Pendientes`, badge de nivel efectivo e historial de los últimos 20 cambios.
- `avanzado` no añade capacidades en el MVP: existe como peldaño alcanzable y se rellena cuando haya una capacidad que lo justifique.
- Elevación exigida en servidor según la matriz de [`00-referencia.md`](00-referencia.md): sin `elevada_hasta` vigente, las rutas de administración responden `403`. La sesión se emite solo canjeando una invitación.
- Gestión de aparatos en `/admin`: lista con etiqueta y último uso, generación de invitación de 72 horas y botón de expulsión.

Aceptación:

1. Un operador nuevo es `principiante`: ve los borradores de catálogo, los promueve y deja pendientes de triage, pero no puede encolar lotes. Los borradores no aparecen en identificación para ningún nivel.
2. Cumplir P1 lo promueve a `intermedio` y el historial lo registra con `origen = p1_automatico`.
3. Bajar a `principiante` deshabilita los lotes sin alterar datos ni borradores; volver a subir los habilita.
4. Promover un borrador con `faltantes` vacío deja el SKU en `ACTIVO` con stock 0; con `faltantes` no vacío devuelve `422`. El `CHECK` de `01` impide por SQL directo un `ACTIVO` sin `codigo`, `precio` o `color_hex`; el conteo de imágenes se valida en la transacción.
5. El preset de sesión expira al cerrar sesión y no cambia el nivel persistente.
6. Completar y promover un borrador salen del flujo del operador con la sesión de dispositivo; la edición de catálogo y la fusión exigen elevación.
7. Sin elevación, la API de administración responde `403`; con `POST /auth/elevar` responde `200` mientras no venza.
8. `ADMIN_PIN` se compara contra hash y nunca aparece en logs; los tokens de sesión y de invitación se guardan como hash y tampoco aparecen.
9. Fusionar tres borradores del mismo modelo deja un padre con tres variantes y sus referencias intactas.
10. Con nivel `principiante`, todo lote se rechaza al encolar con `NIVEL_INSUFICIENTE`, la captura individual funciona con y sin red y la Bandeja no se abre; en ningún nivel un borrador aparece como candidato de identificación.
11. Una sesión elevada también abre los endpoints de operador; una sesión sin elevar responde `403` en los de administración.
12. Con sesión sin elevar, `POST /skus/:id/promover` y `POST /skus/:id/archivar` responden `200`, también dentro de un lote; `POST /productos/:id/merge` y `POST /maintenance/purge` responden `403`.
13. Un bloqueo por nivel responde `NIVEL_INSUFICIENTE` y no un `403`.
14. Revocar un aparato corta su sesión en la siguiente petición y deja válidas las demás sesiones.

## F9 — Endurecimiento

**Gate:** `verify:fast` + `verify:full`

Entregables:

- `code` estable en toda la cadena, `request_id` en cada respuesta y traducción de SQLSTATE a respuestas estables.
- CORS por lista exacta y rate limit por IP con `Retry-After`.
- Sentry en `api`, `web` y `vision` con un solo proyecto, tags `service` y `environment`, `request_id` como etiqueta, scrubbing de PII, sin imágenes ni vectores. Sin `SENTRY_DSN` no se inicializa.
- Logs JSON con claves sensibles redactadas (`token`, `password`, `authorization`, `DATABASE_URL`).
- Aviso de privacidad mínimo: qué se fotografía, dónde se guarda y cuánto se conserva.
- Worker de Cloudflare: sirve el build y hace proxy de `/api` con pass-through de `text/event-stream`, usando `API_ORIGIN`.
- Regla de borde `Bypass` para `/api/*` con "bypass cache on cookie", **solo si** el Worker cuelga de un dominio propio en una zona de Cloudflare. Por D36 el MVP se queda en `*.workers.dev`, así que hoy la comprobación es que `/api/*` llega con `Cache-Control: no-store`; la regla se crea el día que exista zona. Llega a F9 y no a F0 por dos razones: necesita una zona, y el riesgo que evita —servir el progreso de un lote a otra sesión— nace con el SSE de F6.5.
- Runbook de despliegue de `dev` y producción (en [`03-operacion.md`](03-operacion.md)).

Aceptación:

1. Un error forzado aparece en Sentry con `request_id`, tags `service` y `environment`, y sin credenciales.
2. Un origen no permitido recibe 403 y un exceso de peticiones recibe 429 con `Retry-After`.
3. Ningún log contiene una imagen, un vector ni un token.
4. El runbook permite desplegar `dev` y producción desde cero sin leer código.
5. El Worker de Cloudflare sirve el build y hace pass-through del stream usando `API_ORIGIN`. Si el Worker tiene zona propia, además la regla `Bypass` deja constancia de que una respuesta de `/api/*` no se cachea; si sigue en `*.workers.dev`, la comprobación es que la respuesta de `/api/*` llega con `Cache-Control: no-store`.

## F10 — Cierre y verificación

**Gate:** `verify:full` + `verify:smoke`

Entregables:

- E2E definitivo dentro de `dev`: cold start → alta con dos fotos → entrada → venta rechazada → venta válida → recaptura → auditoría → edición partida → purga.
- E2E de variantes: tres altas rápidas de cajas iguales producen tres borradores; la fusión deja un padre con tres variantes y referencias intactas; la venta en borrador se rechaza y se libera al promover.
- E2E de cola offline: captura sin red, recarga, reconexión, una sola fila en cada tabla.
- E2E de lote: tres fotos, una rechazada por calidad, 202, progreso por SSE y lote `PARCIAL` con dos `OK` y uno `ERROR`; ningún movimiento desde el lote de capturas.
- Demo reproducible con semilla fija y datos sintéticos sobre `dev`.
- `verify:smoke` de producción de solo lectura.
- README de arranque para un tercero.

Aceptación:

1. `verify:full` pasa en un clon limpio con credenciales de `dev` y falla rápido si faltan.
2. El E2E definitivo corre dentro de `dev` con Railway, Neon `dev` y R2 `dev/`.
3. El E2E de variantes deja un padre con tres variantes en `BORRADOR`, referencias intactas, y libera la venta al promover.
4. El E2E de cola offline deja una sola fila por tabla tras tres reintentos.
5. El E2E de lote termina `PARCIAL` con dos `OK` y uno `ERROR` y no escribe movimientos desde capturas.
6. La demo termina imprimiendo su propio veredicto sobre `dev`.
7. `verify:smoke` contra producción es de solo lectura: salud y lecturas; no escribe, no migra, no crea altas, no registra movimientos y no purga; se dispara por capacidad nueva y no en cada despliegue.
8. Los criterios de este archivo quedan cubiertos o explícitamente diferidos.
9. El README permite arrancar el proyecto desde cero.
