---
document: MVP StockyApp — esquema v2 (DDL)
role: única fuente normativa del esquema; se carga solo en las fases que tocan base de datos
language: es
updated: 2026-12-04
depends_on: 00-referencia.md
---

# 01 — Esquema v2 (DDL)

Este archivo es la **única fuente normativa del esquema**. [`00-referencia.md`](00-referencia.md) describe producto, reglas y contratos; [`02-fases.md`](02-fases.md) y [`03-operacion.md`](03-operacion.md) lo referencian sin repetir columnas, tipos ni índices.

Reglas de aplicación:

- Base nueva y vacía. No hay datos históricos ni parches en sitio.
- Una sola línea base: `sql/migrations/001_baseline_v2.sql`.
- La misma línea base se aplica con el mismo comando a Neon `dev` y a producción.
- SQL crudo y parametrizado. Sin ORM ni query builder.
- El archivo es idempotente: `IF NOT EXISTS`, `ON CONFLICT DO NOTHING` y `CREATE OR REPLACE VIEW`.
- Sin tabla de seguimiento de migraciones; reejecutar la línea base no falla ni duplica.
- El orden de las secciones es el orden de aplicación: dependencias antes que dependientes.

## 1. Extensiones

```sql
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
```

## 2. Acceso y configuración

```sql
-- El único secreto del sistema vive en el entorno (`ADMIN_PIN`).
-- No existe tabla de personas: la identidad de la app es el aparato y su etiqueta es el único rastro.

-- Invitación de un solo uso: el token viaja en el fragmento del enlace y aquí solo se guarda su hash.
CREATE TABLE IF NOT EXISTS invitaciones (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash   text NOT NULL UNIQUE,
  etiqueta     text NOT NULL,
  expira_en    timestamptz NOT NULL,
  consumida_en timestamptz,
  creada_en    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS invitaciones_vigentes
  ON invitaciones (expira_en) WHERE consumida_en IS NULL;

-- Sesión de dispositivo: cookie `__Host-sesion`. La elevación es estado de la fila, no otra cookie.
-- Sin `operador_id`: la sesión es la credencial y la etiqueta describe el aparato, no a una persona.
CREATE TABLE IF NOT EXISTS sesiones_dispositivos (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash    text NOT NULL UNIQUE,
  etiqueta      text NOT NULL,
  elevada_hasta timestamptz,
  expira_en     timestamptz NOT NULL,
  ultimo_uso_en timestamptz,
  revocada_en   timestamptz,
  creada_en     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sesiones_vigentes
  ON sesiones_dispositivos (expira_en) WHERE revocada_en IS NULL;

CREATE TABLE IF NOT EXISTS categorias (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id   uuid REFERENCES categorias(id) ON DELETE RESTRICT,
  nombre      text NOT NULL,
  slug        text NOT NULL UNIQUE,
  activo      boolean NOT NULL DEFAULT true,
  es_default  boolean NOT NULL DEFAULT false,
  creado_en   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS categorias_parent ON categorias (parent_id);
CREATE UNIQUE INDEX IF NOT EXISTS categorias_un_default
  ON categorias (es_default) WHERE es_default;

INSERT INTO categorias (id, nombre, slug, es_default) VALUES
  ('00000000-0000-4000-8000-000000000100', 'Categoría por definir', 'por-definir', true)
ON CONFLICT (slug) DO NOTHING;

CREATE TABLE IF NOT EXISTS unidades (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo     text NOT NULL UNIQUE,
  nombre     text NOT NULL,
  activo     boolean NOT NULL DEFAULT true,
  creado_en  timestamptz NOT NULL DEFAULT now()
);

INSERT INTO unidades (id, codigo, nombre) VALUES
  ('00000000-0000-4000-8000-000000000001', 'pieza', 'Pieza'),
  ('00000000-0000-4000-8000-000000000002', 'caja',  'Caja'),
  ('00000000-0000-4000-8000-000000000003', 'set',   'Set'),
  ('00000000-0000-4000-8000-000000000004', 'par',   'Par'),
  ('00000000-0000-4000-8000-000000000005', 'metro', 'Metro')
ON CONFLICT (codigo) DO NOTHING;

CREATE TABLE IF NOT EXISTS ubicaciones (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo     text NOT NULL UNIQUE,
  nombre     text NOT NULL,
  pasillo    text,
  estante    text,
  zona       text NOT NULL DEFAULT 'fija' CHECK (zona IN ('fija', 'temporal')),
  activo     boolean NOT NULL DEFAULT true,
  creado_en  timestamptz NOT NULL DEFAULT now()
);

INSERT INTO ubicaciones (id, codigo, nombre, zona) VALUES
  ('00000000-0000-4000-8000-000000000200', 'ZONA-TEMPORAL', 'Zona temporal', 'temporal')
ON CONFLICT (codigo) DO NOTHING;
```

## 3. Par de visión y configuración

```sql
CREATE TABLE IF NOT EXISTS modelos_vision (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre         text NOT NULL UNIQUE,
  seg_model_id   text NOT NULL,
  seg_input_size integer NOT NULL,
  seg_quant      text NOT NULL CHECK (seg_quant IN ('fp32', 'int8_qdq')),
  embed_model_id text NOT NULL,
  embed_dim      integer NOT NULL,
  embed_pooling  text NOT NULL DEFAULT 'cls',
  activo         boolean NOT NULL DEFAULT false,
  creado_en      timestamptz NOT NULL DEFAULT now()
);

-- Un solo par activo a la vez: dos pares activos harían ambigua la escritura.
CREATE UNIQUE INDEX IF NOT EXISTS modelos_vision_un_activo
  ON modelos_vision (activo) WHERE activo;

-- Par canónico del MVP. El handshake compara esta fila con `/ready` de visión.
UPDATE modelos_vision SET activo = false WHERE activo;

INSERT INTO modelos_vision
  (id, nombre, seg_model_id, seg_input_size, seg_quant,
   embed_model_id, embed_dim, embed_pooling, activo)
VALUES (
  'b6f1c1a4-6a5e-4d3b-9f2a-1c0d7e5a9b21',
  'dino_v3_vitb16_ben2',
  'PramaLLC/BEN2',
  1024,
  'fp32',
  'onnx-community/dinov3-vitb16-pretrain-lvd1689m-ONNX',
  768,
  'cls',
  true
)
ON CONFLICT (nombre) DO UPDATE SET
  seg_model_id   = EXCLUDED.seg_model_id,
  seg_input_size = EXCLUDED.seg_input_size,
  seg_quant      = EXCLUDED.seg_quant,
  embed_model_id = EXCLUDED.embed_model_id,
  embed_dim      = EXCLUDED.embed_dim,
  embed_pooling  = EXCLUDED.embed_pooling,
  activo         = true;

CREATE TABLE IF NOT EXISTS configuracion (
  clave         text PRIMARY KEY,
  valor         jsonb NOT NULL,
  actualizado_en timestamptz NOT NULL DEFAULT now()
);

INSERT INTO configuracion (clave, valor) VALUES
  ('nivel_experiencia', '"principiante"'::jsonb),
  ('nivel_promocion', '{"altas":5,"capturas":20,"consultas":20,"amplitud":1}'::jsonb)
ON CONFLICT (clave) DO NOTHING;
```

## 4. Fotos y catálogo

```sql
CREATE TABLE IF NOT EXISTS fotos (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_key    text NOT NULL UNIQUE,
  miniatura_key text,
  recorte_key   text,
  permanente    boolean NOT NULL DEFAULT false,
  mime          text NOT NULL,
  ancho         integer,
  alto          integer,
  bytes         integer,
  hash_sha256   text,
  creado_en     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fotos_estanteria CHECK (
    (permanente AND bucket_key ~ '^(dev/)?catalogo/.+')
    OR (NOT permanente AND bucket_key ~ '^(dev/)?tmp/.+')
  )
);

CREATE INDEX IF NOT EXISTS fotos_estanteria_edad
  ON fotos (creado_en) WHERE NOT permanente;

CREATE TABLE IF NOT EXISTS productos (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  categoria_id    uuid REFERENCES categorias(id) ON DELETE RESTRICT,
  nombre          text NOT NULL,
  descripcion     text,
  estado_catalogo text NOT NULL DEFAULT 'BORRADOR'
                  CHECK (estado_catalogo IN ('BORRADOR', 'ACTIVO', 'ARCHIVADO')),
  creado_en       timestamptz NOT NULL DEFAULT now(),
  actualizado_en  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT productos_activo_con_categoria
    CHECK (estado_catalogo <> 'ACTIVO' OR categoria_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS productos_categoria
  ON productos (categoria_id, estado_catalogo);

CREATE TABLE IF NOT EXISTS skus (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  producto_id       uuid NOT NULL REFERENCES productos(id) ON DELETE RESTRICT,
  codigo            text UNIQUE,
  atributos         jsonb NOT NULL DEFAULT '{}'::jsonb,
  color_hex         text,
  color_lab         vector(3),   -- medoid de los colores de sus referencias activas
  unidad_id         uuid NOT NULL REFERENCES unidades(id) ON DELETE RESTRICT,
  precio            numeric(12,2) CHECK (precio IS NULL OR precio >= 0),
  costo_referencia  numeric(12,2) CHECK (costo_referencia IS NULL OR costo_referencia >= 0),
  moneda            text NOT NULL DEFAULT 'MXN',
  medidas           jsonb,
  estado_catalogo   text NOT NULL DEFAULT 'BORRADOR'
                    CHECK (estado_catalogo IN ('BORRADOR', 'ACTIVO', 'ARCHIVADO')),
  estado_ciclo_vida text NOT NULL DEFAULT 'activo'
                    CHECK (estado_ciclo_vida IN ('activo', 'agotado', 'purgado')),
  fecha_ingreso     timestamptz NOT NULL DEFAULT now(),
  fecha_agotado     timestamptz,
  purgar_desde      timestamptz,
  creado_en         timestamptz NOT NULL DEFAULT now(),
  actualizado_en    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT skus_activo_completo CHECK (
    estado_catalogo <> 'ACTIVO'
    OR (codigo IS NOT NULL AND precio IS NOT NULL AND color_hex IS NOT NULL
        AND color_lab IS NOT NULL)
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS skus_variante_unica
  ON skus (producto_id, atributos) WHERE estado_catalogo = 'ACTIVO';
CREATE INDEX IF NOT EXISTS skus_atributos_gin ON skus USING gin (atributos);
CREATE INDEX IF NOT EXISTS skus_producto ON skus (producto_id);
CREATE INDEX IF NOT EXISTS skus_estado_ciclo ON skus (estado_ciclo_vida, fecha_agotado);

CREATE TABLE IF NOT EXISTS producto_ediciones (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  producto_id uuid NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
  campos      text[] NOT NULL,
  antes       jsonb NOT NULL,
  despues     jsonb NOT NULL,
  origen      text NOT NULL DEFAULT 'manual'
              CHECK (origen IN ('manual', 'archivo', 'reactivacion', 'merge',
                                'promocion', 'sistema')),
  creado_en   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS producto_ediciones_producto
  ON producto_ediciones (producto_id, creado_en DESC);

CREATE TABLE IF NOT EXISTS sku_ediciones (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku_id     uuid NOT NULL REFERENCES skus(id) ON DELETE CASCADE,
  campos     text[] NOT NULL,
  antes      jsonb NOT NULL,
  despues    jsonb NOT NULL,
  origen     text NOT NULL DEFAULT 'manual'
             CHECK (origen IN ('manual', 'merge', 'promocion', 'sistema')),
  creado_en  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sku_ediciones_sku
  ON sku_ediciones (sku_id, creado_en DESC);
```

## 5. Identidad visual

```sql
CREATE TABLE IF NOT EXISTS referencias_visuales (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  foto_id          uuid NOT NULL REFERENCES fotos(id) ON DELETE RESTRICT,
  modelo_vision_id uuid NOT NULL REFERENCES modelos_vision(id) ON DELETE RESTRICT,
  embedding        halfvec(768) NOT NULL,
  color_lab        vector(3),   -- firma CIELAB de esta foto; insumo del medoid del SKU
  vista            text NOT NULL DEFAULT 'frontal'
                   CHECK (vista IN ('frontal', 'detalle', 'giro_0', 'giro_6',
                                    'giro_12', 'giro_18', 'otra')),
  recorte_key      text,
  calidad          jsonb,
  orden            integer NOT NULL DEFAULT 0,
  activo           boolean NOT NULL DEFAULT true,
  categoria_id     uuid REFERENCES categorias(id) ON DELETE RESTRICT,
  producto_id      uuid REFERENCES productos(id) ON DELETE RESTRICT,
  sku_id           uuid REFERENCES skus(id) ON DELETE CASCADE,
  creado_en        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT referencias_visuales_un_nivel
    CHECK (num_nonnulls(categoria_id, producto_id, sku_id) = 1)
);

CREATE INDEX IF NOT EXISTS referencias_visuales_hnsw
  ON referencias_visuales USING hnsw (embedding halfvec_ip_ops);
CREATE INDEX IF NOT EXISTS referencias_visuales_modelo_activo
  ON referencias_visuales (modelo_vision_id, activo);
CREATE INDEX IF NOT EXISTS referencias_visuales_sku
  ON referencias_visuales (sku_id) WHERE sku_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS referencias_visuales_producto
  ON referencias_visuales (producto_id) WHERE producto_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS referencias_visuales_categoria
  ON referencias_visuales (categoria_id) WHERE categoria_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS referencias_visuales_foto
  ON referencias_visuales (foto_id);

CREATE TABLE IF NOT EXISTS sku_ubicaciones (
  sku_id       uuid NOT NULL REFERENCES skus(id) ON DELETE CASCADE,
  ubicacion_id uuid NOT NULL REFERENCES ubicaciones(id) ON DELETE RESTRICT,
  es_principal boolean NOT NULL DEFAULT false,
  creado_en    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sku_id, ubicacion_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS sku_ubicaciones_principal
  ON sku_ubicaciones (sku_id) WHERE es_principal;

CREATE TABLE IF NOT EXISTS ubicacion_fotos (
  ubicacion_id uuid NOT NULL REFERENCES ubicaciones(id) ON DELETE CASCADE,
  foto_id      uuid NOT NULL REFERENCES fotos(id) ON DELETE RESTRICT,
  tipo         text NOT NULL DEFAULT 'detalle'
               CHECK (tipo IN ('fachada', 'estante', 'detalle', 'otra')),
  creado_en    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ubicacion_id, foto_id)
);
```

## 6. Operación masiva

Las tablas de lotes se crean antes de `movimientos` y `capturas` porque ambas las referencian.

```sql
CREATE TABLE IF NOT EXISTS lotes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_lote_id  text NOT NULL UNIQUE,
  tipo            text NOT NULL CHECK (tipo IN ('capturas', 'efectos')),
  estado          text NOT NULL DEFAULT 'PENDIENTE'
                  CHECK (estado IN ('PENDIENTE', 'PROCESANDO', 'COMPLETADO',
                                    'PARCIAL', 'FALLIDO', 'CANCELADO')),
  total           integer NOT NULL CHECK (total > 0),
  procesados      integer NOT NULL DEFAULT 0,
  exitosos        integer NOT NULL DEFAULT 0,
  fallidos        integer NOT NULL DEFAULT 0,
  -- Con qué credencial se encoló. Es procedencia, no autorización: se resuelve al encolar.
  credencial      text NOT NULL DEFAULT 'dispositivo'
                  CHECK (credencial IN ('dispositivo', 'elevada')),
  lote_origen_id  uuid REFERENCES lotes(id) ON DELETE SET NULL,
  confirmado_en   timestamptz,
  creado_en       timestamptz NOT NULL DEFAULT now(),
  actualizado_en  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lotes_efectos_confirmados CHECK (
    (tipo = 'capturas' AND lote_origen_id IS NULL)
    OR (tipo = 'efectos' AND confirmado_en IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS lotes_abiertos ON lotes (estado, creado_en);
CREATE INDEX IF NOT EXISTS lotes_recientes ON lotes (creado_en DESC);
CREATE INDEX IF NOT EXISTS lotes_origen
  ON lotes (lote_origen_id) WHERE lote_origen_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS lote_items (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lote_id            uuid NOT NULL REFERENCES lotes(id) ON DELETE CASCADE,
  client_item_id     text NOT NULL,
  estado             text NOT NULL DEFAULT 'PENDIENTE'
                     CHECK (estado IN ('PENDIENTE', 'PROCESANDO', 'OK',
                                       'ERROR', 'OMITIDO')),
  payload            jsonb NOT NULL,
  resultado          jsonb,
  error_code         text CHECK (error_code IS NULL OR error_code ~ '^[A-Z][A-Z_]*$'),
  intentos           integer NOT NULL DEFAULT 0,
  proximo_intento_en timestamptz NOT NULL DEFAULT now(),
  creado_en          timestamptz NOT NULL DEFAULT now(),
  actualizado_en     timestamptz NOT NULL DEFAULT now(),
  -- Por lote, no global: una tanda cancelada se reenvía con los mismos identificadores.
  UNIQUE (lote_id, client_item_id)
);

CREATE INDEX IF NOT EXISTS lote_items_cola ON lote_items (estado, proximo_intento_en);
CREATE INDEX IF NOT EXISTS lote_items_lote ON lote_items (lote_id, estado);
```

## 7. Operación

```sql
CREATE TABLE IF NOT EXISTS movimientos (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku_id                  uuid NOT NULL REFERENCES skus(id) ON DELETE RESTRICT,
  tipo                    text NOT NULL
                          CHECK (tipo IN ('entrada', 'venta', 'merma',
                                          'devolucion', 'ajuste')),
  cantidad                integer NOT NULL CHECK (cantidad > 0),
  signo                   smallint NOT NULL CHECK (signo IN (-1, 1)),
  unidad_id               uuid NOT NULL REFERENCES unidades(id) ON DELETE RESTRICT,
  ubicacion_id            uuid REFERENCES ubicaciones(id) ON DELETE RESTRICT,
  foto_id                 uuid REFERENCES fotos(id) ON DELETE SET NULL,
  client_movimiento_id    text NOT NULL UNIQUE,
  nota                    text,
  precio_unitario_momento numeric(12,2),
  costo_unitario_momento  numeric(12,2),
  lote_item_id            uuid REFERENCES lote_items(id) ON DELETE SET NULL,
  creado_en               timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT movimientos_signo_coherente CHECK (
    (tipo IN ('entrada', 'devolucion') AND signo = 1)
    OR (tipo IN ('venta', 'merma') AND signo = -1)
    OR (tipo = 'ajuste')
  )
);

CREATE INDEX IF NOT EXISTS movimientos_sku_fecha
  ON movimientos (sku_id, creado_en DESC);
CREATE INDEX IF NOT EXISTS movimientos_fecha ON movimientos (creado_en DESC);
CREATE INDEX IF NOT EXISTS movimientos_lote_item
  ON movimientos (lote_item_id) WHERE lote_item_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS capturas (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_captura_id  text NOT NULL UNIQUE,
  sku_id             uuid REFERENCES skus(id) ON DELETE SET NULL,
  categoria_id       uuid REFERENCES categorias(id) ON DELETE SET NULL,
  modelo_vision_id   uuid REFERENCES modelos_vision(id) ON DELETE SET NULL,
  decision           text NOT NULL
                     CHECK (decision IN ('ALTA_MANUAL', 'PRODUCTOS', 'CATEGORIAS')),
  motivo             text NOT NULL,
  salida             text NOT NULL
                     CHECK (salida IN ('E0_V', 'E0_M', 'E1', 'CATEGORIAS', 'ALTA_MANUAL')),
  embedding          halfvec(768),
  color_lab          vector(3),
  scores             jsonb NOT NULL DEFAULT '[]'::jsonb,
  metricas           jsonb NOT NULL,
  foto_id            uuid REFERENCES fotos(id) ON DELETE SET NULL,
  medios_retirados_en timestamptz,
  parametros_version integer NOT NULL,
  presentacion_version integer NOT NULL,
  latencia_ms        jsonb,
  lote_item_id       uuid REFERENCES lote_items(id) ON DELETE SET NULL,
  creado_en          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT capturas_medios_retirados CHECK (
    medios_retirados_en IS NULL
    OR foto_id IS NULL
  )
);

CREATE INDEX IF NOT EXISTS capturas_fecha ON capturas (creado_en DESC);
CREATE INDEX IF NOT EXISTS capturas_decision ON capturas (decision, creado_en DESC);
CREATE INDEX IF NOT EXISTS capturas_sku ON capturas (sku_id, creado_en DESC);
CREATE INDEX IF NOT EXISTS capturas_modelo_vision
  ON capturas (modelo_vision_id, creado_en DESC);
CREATE INDEX IF NOT EXISTS capturas_lote_item
  ON capturas (lote_item_id) WHERE lote_item_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS capturas_retencion
  ON capturas (creado_en) WHERE medios_retirados_en IS NULL;

CREATE TABLE IF NOT EXISTS captura_drilldowns (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  captura_id         uuid NOT NULL REFERENCES capturas(id) ON DELETE CASCADE,
  categoria_id       uuid NOT NULL REFERENCES categorias(id) ON DELETE RESTRICT,
  decision           text NOT NULL
                     CHECK (decision IN ('PRODUCTOS', 'CATEGORIAS', 'ALTA_MANUAL')),
  motivo             text,
  candidatos         jsonb NOT NULL,
  metricas           jsonb,
  parametros_version integer NOT NULL,
  creado_en          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS captura_drilldowns_captura
  ON captura_drilldowns (captura_id, creado_en DESC);

CREATE TABLE IF NOT EXISTS captura_feedback (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  captura_id  uuid NOT NULL REFERENCES capturas(id) ON DELETE CASCADE,
  -- 'derivado' es un pendiente de triage: la captura se resuelve después, sin identidad falsa.
  resultado   text NOT NULL
              CHECK (resultado IN ('correcto', 'incorrecto', 'alta_nueva', 'derivado')),
  sku_id      uuid REFERENCES skus(id) ON DELETE SET NULL,
  nota        text,
  creado_en   timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS captura_feedback_captura
  ON captura_feedback (captura_id, creado_en DESC);

CREATE TABLE IF NOT EXISTS sku_estado_historial (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku_id          uuid NOT NULL REFERENCES skus(id) ON DELETE CASCADE,
  estado_anterior text NOT NULL,
  estado_nuevo    text NOT NULL,
  motivo          text,
  origen          text NOT NULL
                  CHECK (origen IN ('alta', 'promocion', 'archivo', 'purga', 'merge')),
  creado_en       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sku_estado_historial_sku
  ON sku_estado_historial (sku_id, creado_en DESC);
```

## 8. Experiencia

```sql
-- Formulario de alta guardado: no es un producto ni un SKU y nunca se busca.
CREATE TABLE IF NOT EXISTS autoguardados (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payload     jsonb NOT NULL DEFAULT '{}'::jsonb,
  foto_ids    uuid[] NOT NULL DEFAULT '{}'::uuid[],
  estado      text NOT NULL DEFAULT 'abierto'
              CHECK (estado IN ('abierto', 'aplicado', 'descartado')),
  creado_en   timestamptz NOT NULL DEFAULT now(),
  actualizado_en timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS autoguardados_estado
  ON autoguardados (estado, actualizado_en DESC);

CREATE TABLE IF NOT EXISTS nivel_experiencia_historial (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nivel_anterior text NOT NULL,
  nivel_nuevo    text NOT NULL,
  origen         text NOT NULL
                 CHECK (origen IN ('onboarding', 'p1_automatico', 'p5_adelanto',
                                   'selector_autorizado', 'preset_sesion')),
  rol            text NOT NULL DEFAULT 'administracion'
                 CHECK (rol IN ('operador', 'administracion', 'sistema')),
  nota           text,
  creado_en      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS nivel_historial_fecha
  ON nivel_experiencia_historial (creado_en DESC);

CREATE TABLE IF NOT EXISTS nivel_actividad (
  scope        text PRIMARY KEY DEFAULT 'default',
  altas        integer NOT NULL DEFAULT 0,
  capturas     integer NOT NULL DEFAULT 0,
  consultas    integer NOT NULL DEFAULT 0,
  correcciones integer NOT NULL DEFAULT 0,  -- reservado: correcciones de un intermedio o experto sobre errores del principiante; hoy sin consumidor
  actualizado_en timestamptz NOT NULL DEFAULT now()
);

INSERT INTO nivel_actividad (scope) VALUES ('default')
ON CONFLICT (scope) DO NOTHING;
```

## 9. Vista `stock_sku`

```sql
CREATE OR REPLACE VIEW stock_sku AS
SELECT s.id AS sku_id, p.id AS producto_id, s.codigo, p.nombre AS producto,
       p.categoria_id, s.atributos, s.estado_catalogo, s.estado_ciclo_vida,
       COALESCE(SUM(m.cantidad * m.signo), 0)::integer AS stock
FROM skus s
JOIN productos p ON p.id = s.producto_id
LEFT JOIN movimientos m ON m.sku_id = s.id
GROUP BY s.id, p.id, s.codigo, p.nombre, p.categoria_id, s.atributos,
         s.estado_catalogo, s.estado_ciclo_vida;
```

## 10. Precisión, redondeo y tolerancias

Todo se calcula en float64 salvo el producto interno, que corre sobre `halfvec`.

| Elemento | Precisión | Tolerancia declarada | Motivo |
|---|---|---|---|
| `embedding` (galería y consulta) | `halfvec` = IEEE 754 binary16, `2^-11` ≈ 4.9e-4 por componente, 3–4 dígitos decimales | n/a | 768 × 2 bytes = 1.5 KB por fila en vez de 3 KB |
| Norma L2 del vector guardado | se normaliza en float64 antes del `INSERT` y se lee de vuelta en `halfvec` | `abs(norma − 1) <= 1e-3`, típico < 1e-4 | el redondeo a binary16 mueve la norma ~2e-5 en promedio |
| Rango de componentes | — | `max(abs(componente)) <= 1`; el componente significativo menor es ~1e-3 | binary16 tiene mínimo normal 6.1e-5 |
| `s1`, `gap`, `std`, `range` | float64 en el cálculo; el producto interno se evalúa en `halfvec` | tolerancia de prueba 1e-3 absoluta | el margen de decisión más estrecho (`stdEmpate` 0.02) es 10× el peor corrimiento |
| `score` y `delta_e` en la respuesta | JSON redondeado a 4 decimales | 1e-4 | la UI no muestra más de un decimal |
| `metricas` (`s1`, `gap`, `std`, `range`) | float64 en el cálculo y en `capturas.metricas`; 4 decimales en la respuesta | tolerancia de prueba 1e-3 | la copia guardada no pierde precisión para auditar ni para comparar entre niveles |
| `color_lab` | `vector(3)` de precisión simple (float4); CIEDE2000 en float64 | `delta_e` con 1e-2 | el salto entre `DELTA_E_VETO` 12 y `DELTA_E_MAX` 20 es 8 |
| Cast en SQL | ambos lados de `<#>` son `halfvec` | `$1::halfvec` explícito en el parámetro | un cast implícito de la columna hacia `vector` desactivaría el índice HNSW |

Invariantes verificables:

1. Una prueba unitaria escribe un embedding normalizado y verifica `abs(norma − 1) <= 1e-3` sobre el valor leído de la base.
2. Consultar con el mismo vector recién escrito devuelve `score >= 0.997`.
3. El script de solo lectura compara `s1`, `gap` y `delta_e` con la misma tolerancia de 1e-3; un corrimiento mayor dispara volver a `vector(768)`, nunca un recálculo silencioso.

## 11. Seeds y datos iniciales

- Categoría `por-definir` con `es_default = true`.
- Unidades `pieza`, `caja`, `set`, `par` y `metro`.
- Ubicación `ZONA-TEMPORAL` de tipo `temporal`.
- Par de visión activo `dino_v3_vitb16_ben2` (BEN2 fp32 1024 + DINOv3 ViT-B/16 768, pooling `cls`).
- `configuracion.nivel_experiencia = "principiante"` y `configuracion.nivel_promocion` con `altas` 5, `capturas` 20, `consultas` 20 y `amplitud` 1: son datos de esa tabla, no constantes de código.
- Fila `default` en `nivel_actividad`.

## 12. Lo que el esquema no define

- Los umbrales de decisión no son tablas ni columnas: viven en `backend/src/decision/parameters.ts` y se versionan con el código.
- La regla de presentación que traduce `motivo` en `salida` tampoco es una tabla: vive en el código con su `presentacion_version`, y las columnas `capturas.salida` y `capturas.presentacion_version` solo guardan lo que se mostró.
- La exclusión de borradores del universo de búsqueda es una regla de aplicación: el esquema guarda el borrador, pero no impide leerlo.
- Un pendiente de triage no tiene tabla propia: es una captura con `captura_feedback.resultado = 'derivado'`, y su lista es una consulta sobre `capturas`.
- El color de identidad de un SKU es un derivado, no un dato de captura: `skus.color_lab` es el medoid de los `referencias_visuales.color_lab` activos, recalculado en la misma transacción que crea o desactiva una referencia. Por eso es inmutable desde `PATCH /skus/:id` y un `ACTIVO` sin él no pasa el `CHECK`.
- No existe identidad de persona en el esquema: el aparato es la credencial y su `etiqueta` es el único rastro. Ninguna lectura ni escritura se recorta por persona, y la auditoría es del hecho y de su fecha.
- Los tokens de invitación y de sesión nunca se guardan en claro: la base guarda `token_hash`. La elevación tampoco es una cookie: es `sesiones_dispositivos.elevada_hasta`.
- El stock no es una columna: se deriva de `movimientos` y se expone en la vista `stock_sku`.
- El secreto no se guarda en la base: `ADMIN_PIN` se compara contra hash desde el entorno. Los tokens de sesión e invitación sí viven en la base, siempre como hash.
- Los binarios no se guardan en la base: `fotos.bucket_key` y `miniatura_key` apuntan a R2.
- La retención de medios vive en el worker y en una variable, no en el esquema: el esquema solo guarda `capturas.medios_retirados_en` y un `CHECK` que impide que una captura con medios retirados conserve su `foto_id`.
- La estantería de una foto no es un campo libre: `fotos.permanente` está atada por `CHECK` al prefijo de `bucket_key`, así que el cuaderno y el nombre del objeto no pueden contradecirse. La limpieza por edad solo mira `tmp/` y nunca `catalogo/`.
- La lista de `lote_items.error_code` no está en el esquema: la base solo valida la forma y la pertenencia vive en `shared`, junto con el mapa que dice cuál reintenta y cuál es terminal.
- El vocabulario de actor no se mezcla: `rol` contesta quién (`operador`, `administracion`, `sistema`) y nombra roles, no cuentas, porque el aparato es la credencial; `lotes.credencial` contesta con qué credencial se encoló (`dispositivo`, `elevada`); los `origen` de auditoría contestan por qué mecanismo, y cada tabla admite solo los mecanismos que pueden escribirla.
- El alcance de la unicidad del cliente es distinto a propósito: `lotes.client_lote_id` es única en toda la base porque identifica un envío, y `lote_items.client_item_id` es única solo dentro de su lote porque una tanda cancelada se reenvía con los mismos identificadores. Repetir un `client_lote_id` devuelve el lote original y nunca mezcla contenido nuevo.
