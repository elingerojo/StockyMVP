-- ============================================================================
-- 001_baseline_v2.sql
-- Unica fuente normativa del esquema (plans/01-esquema-ddl.md).
-- Idempotente: IF NOT EXISTS / ON CONFLICT DO NOTHING / CREATE OR REPLACE VIEW.
-- Sin tabla de seguimiento: reejecutar no falla ni duplica.
-- El orden es el orden de aplicacion: dependencias antes que dependientes.
-- ============================================================================

-- 1. Extensiones
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 2. Acceso y configuracion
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
  ('00000000-0000-4000-8000-000000000100', 'Categoria por definir', 'por-definir', true)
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

-- 3. Par de vision y configuracion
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

CREATE UNIQUE INDEX IF NOT EXISTS modelos_vision_un_activo
  ON modelos_vision (activo) WHERE activo;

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

-- 4. Fotos y catalogo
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
  color_lab         vector(3),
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

-- 5. Identidad visual
CREATE TABLE IF NOT EXISTS referencias_visuales (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  foto_id          uuid NOT NULL REFERENCES fotos(id) ON DELETE RESTRICT,
  modelo_vision_id uuid NOT NULL REFERENCES modelos_vision(id) ON DELETE RESTRICT,
  embedding        halfvec(768) NOT NULL,
  color_lab        vector(3),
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

-- 6. Operacion masiva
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
  UNIQUE (lote_id, client_item_id)
);

CREATE INDEX IF NOT EXISTS lote_items_cola ON lote_items (estado, proximo_intento_en);
CREATE INDEX IF NOT EXISTS lote_items_lote ON lote_items (lote_id, estado);

-- 7. Operacion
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

-- 8. Experiencia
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
  correcciones integer NOT NULL DEFAULT 0,
  actualizado_en timestamptz NOT NULL DEFAULT now()
);

INSERT INTO nivel_actividad (scope) VALUES ('default')
ON CONFLICT (scope) DO NOTHING;

-- 9. Vista stock_sku
CREATE OR REPLACE VIEW stock_sku AS
SELECT s.id AS sku_id, p.id AS producto_id, s.codigo, p.nombre AS producto,
       p.categoria_id, s.atributos, s.estado_catalogo, s.estado_ciclo_vida,
       COALESCE(SUM(m.cantidad * m.signo), 0)::integer AS stock
FROM skus s
JOIN productos p ON p.id = s.producto_id
LEFT JOIN movimientos m ON m.sku_id = s.id
GROUP BY s.id, p.id, s.codigo, p.nombre, p.categoria_id, s.atributos,
         s.estado_catalogo, s.estado_ciclo_vida;
