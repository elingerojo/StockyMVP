import type {
  CandidatoNivel,
  Decision,
  EstadoCatalogo,
  EstadoCicloVida,
  FeedbackResultado,
  FaltanteKey,
  LoteCredencial,
  LoteEstado,
  LoteItemEstado,
  LoteTipo,
  Motivo,
  NivelExperiencia,
  OperacionLote,
  Salida,
} from './constants';

/** One candidate from the top of a single level. The vector never leaves the server. */
export interface Candidato {
  nivel: CandidatoNivel;
  /** Owner id at that level (sku_id, producto_id or categoria_id). */
  id: string;
  producto_id?: string | null;
  /** Similarity (shape + color), 0..1, rounded to 4 decimals in the response. */
  score: number;
  /** CIEDE2000 against the measured color. Present for SKU/PRODUCTO. */
  delta_e?: number;
  codigo?: string | null;
  nombre?: string | null;
}

/** Fixed-shape metrics, identical for every experience level. */
export interface Metricas {
  s1: number;
  gap: number;
  std: number;
  range: number;
  parametros_version: number;
}

/** Closed list of server-computed capabilities. Exactly two keys. */
export interface Flags {
  puede_lote: boolean;
  puede_catalogo: boolean;
}

export interface CapturaResponse {
  captura_id: string;
  decision: Decision;
  motivo: Motivo;
  salida: Salida;
  presentacion_version: number;
  candidatos: Candidato[];
  metricas: Metricas;
  flags: Flags;
  params: {
    parametros_version: number;
  };
}

export interface CompletenessInput {
  fotoCount: number;
  codigo?: string | null;
  precio?: number | null;
  colorHex?: string | null;
  colorLab?: readonly number[] | null;
  unidadId?: string | null;
  categoriaId?: string | null;
}

export interface FaltantesResult {
  faltantes: FaltanteKey[];
  completo: boolean;
}

export interface FeedbackInput {
  resultado: FeedbackResultado;
  nota?: string;
  sku_id?: string | null;
}

/** Respuesta de `POST /fotos`; la url solo existe con R2_MODE=fake. */
export interface FotoUploadResponse {
  foto_id: string;
  url: string | null;
}

/**
 * Resultado de un alta o de una promoción (F4). `faltantes` vacío es la única
 * condición para promover; `estado_catalogo` refleja lo que quedó guardado.
 */
export interface CatalogWriteResult {
  producto_id: string;
  sku_id: string;
  estado_catalogo: EstadoCatalogo;
  producto_estado: EstadoCatalogo;
  faltantes: FaltanteKey[];
}

export interface NivelEfectivo {
  persistente: NivelExperiencia;
  preset: NivelExperiencia | null;
  efectivo: NivelExperiencia;
}

// ---------------------------------------------------------------------------
// F5 — libro de stock, consulta y edición ligera
// ---------------------------------------------------------------------------

/** Movimiento tal como lo devuelve `POST /movimientos` (fechas en ISO 8601). */
export interface MovimientoApi {
  id: string;
  sku_id: string;
  tipo: string;
  cantidad: number;
  signo: number;
  unidad_id: string;
  ubicacion_id: string | null;
  foto_id: string | null;
  client_movimiento_id: string;
  nota: string | null;
  precio_unitario_momento: number | null;
  costo_unitario_momento: number | null;
  creado_en: string;
}

/** El stock es derivado: siempre vuelve junto al movimiento aplicado. */
export interface MovimientoResponse {
  movimiento: MovimientoApi;
  stock: number;
}

/** Una fila de `GET /skus`; el stock se lee de la vista `stock_sku`. */
export interface SkuListItem {
  id: string;
  producto_id: string;
  codigo: string | null;
  nombre_producto: string;
  categoria_id: string | null;
  atributos: Record<string, unknown>;
  estado_catalogo: EstadoCatalogo;
  estado_ciclo_vida: EstadoCicloVida;
  precio: number | null;
  color_hex: string | null;
  stock: number;
  creado_en: string;
}

export interface SkuListResponse {
  items: SkuListItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface SkuUbicacionItem {
  id: string;
  codigo: string;
  nombre: string;
  es_principal: boolean;
}

export interface SkuFotoItem {
  foto_id: string;
  vista: string;
  orden: number;
}

export interface SkuEstadoCambio {
  estado_anterior: string;
  estado_nuevo: string;
  motivo: string | null;
  origen: string;
  creado_en: string;
}

export interface SkuEdicionItem {
  campos: string[];
  antes: unknown;
  despues: unknown;
  origen: string;
  creado_en: string;
}

export interface SkuDetalle {
  id: string;
  producto_id: string;
  codigo: string | null;
  atributos: Record<string, unknown>;
  color_hex: string | null;
  unidad_id: string;
  precio: number | null;
  costo_referencia: number | null;
  estado_catalogo: EstadoCatalogo;
  estado_ciclo_vida: EstadoCicloVida;
  nombre_producto: string;
  categoria_id: string | null;
  creado_en: string;
}

export interface CapturaResumen {
  captura_id: string;
  decision: Decision;
  motivo: Motivo;
  salida: Salida;
  creado_en: string;
}

/** Ficha de `GET /skus/:id`: stock derivado, historial y capturas recientes. */
export interface SkuFichaResponse {
  sku: SkuDetalle;
  stock: number;
  ubicaciones: SkuUbicacionItem[];
  fotos: SkuFotoItem[];
  /** Movimientos del libro de stock, en orden descendente. */
  movimientos: MovimientoApi[];
  /** Cambios de `estado_catalogo`, en orden descendente. */
  historial: SkuEstadoCambio[];
  ediciones: SkuEdicionItem[];
  capturas: CapturaResumen[];
}

export interface ProductoEdicionItem {
  campos: string[];
  antes: unknown;
  despues: unknown;
  origen: string;
  creado_en: string;
}

/** `GET /productos/:id` (F5): el modelo con sus variantes. */
export interface ProductoDetalleResponse {
  producto: {
    id: string;
    nombre: string;
    descripcion: string | null;
    categoria_id: string | null;
    estado_catalogo: EstadoCatalogo;
    creado_en: string;
  };
  skus: SkuListItem[];
}

export interface ArchivarSkuResponse {
  sku_id: string;
  estado_catalogo: EstadoCatalogo;
  /** Aviso: si el stock no es 0, la variante se archiva igual. */
  stock: number;
}

export interface ArchivarProductoResponse {
  producto_id: string;
  estado_catalogo: EstadoCatalogo;
  skus_archivados: number;
}

export interface MergeProductosResponse {
  producto_id: string;
  skus_movidos: number;
  productos_eliminados: string[];
}

// ---------------------------------------------------------------------------
// F6.5 — lotes, worker y SSE
// ---------------------------------------------------------------------------

/** Un lote tal como lo devuelve `GET /lotes` y `GET /lotes/:id`. */
export interface LoteApi {
  id: string;
  client_lote_id: string;
  tipo: LoteTipo;
  estado: LoteEstado;
  total: number;
  procesados: number;
  exitosos: number;
  fallidos: number;
  /** Procedencia al encolar, no autorizacion (00 §8). */
  credencial: LoteCredencial;
  lote_origen_id: string | null;
  confirmado_en: string | null;
  creado_en: string;
  actualizado_en: string;
}

/** Un item de lote con su payload y su resultado ya resuelto. */
export interface LoteItemApi {
  id: string;
  lote_id: string;
  client_item_id: string;
  estado: LoteItemEstado;
  operacion: OperacionLote | null;
  payload: Record<string, unknown>;
  resultado: unknown;
  error_code: string | null;
  intentos: number;
  proximo_intento_en: string | null;
  creado_en: string;
  actualizado_en: string;
}

/** `POST /lotes` responde `202` con esta forma, sin mantener la conexion. */
export interface LoteCreateResponse {
  lote_id: string;
  estado: LoteEstado;
  total: number;
}

export interface LoteListResponse {
  lotes: LoteApi[];
}

export interface LoteItemsResponse {
  lote_id: string;
  items: LoteItemApi[];
}

/** Progreso que viaja por `GET /lotes/:id/eventos` (SSE) y como respaldo. */
export interface LoteProgresoEvento {
  lote_id: string;
  estado: LoteEstado;
  total: number;
  procesados: number;
  exitosos: number;
  fallidos: number;
  actualizado_en: string;
}

// ---------------------------------------------------------------------------
// F7 — auditoría, pendientes de triage, métricas y purga
// ---------------------------------------------------------------------------

/**
 * Captura auditada (`GET /capturas`). Incluye el Top-12 de candidatos con su
 * `nivel`, la `latencia_ms` por etapa y la marca de medios retirados. El vector
 * nunca aparece.
 */
export interface CapturaAuditoria {
  captura_id: string;
  client_captura_id: string;
  decision: Decision;
  motivo: Motivo;
  salida: Salida;
  presentacion_version: number;
  parametros_version: number;
  candidatos: Candidato[];
  metricas: Metricas;
  foto_id: string | null;
  medios_retirados_en: string | null;
  latencia_ms: Record<string, number> | null;
  creado_en: string;
}

export interface CapturasListResponse {
  capturas: CapturaAuditoria[];
}

/** Un fallback no es identidad: vive como estado de la captura (I29). */
export interface PendienteTriageApi extends CapturaAuditoria {
  derivado_en: string;
  antiguedad_dias: number;
  medios_retirados: boolean;
  /** `false` mientras no exista un feedback posterior que lo resuelva. */
  resuelto: boolean;
}

export interface PendientesResponse {
  capturas: PendienteTriageApi[];
}

/** Latencia agregada (p50/p95 en milisegundos). */
export interface LatenciaBase {
  n: number;
  p50: number | null;
  p95: number | null;
}

/** Una etapa de `capturas.latencia_ms` (`vision`, `busqueda`, `decision`, `total`). */
export interface LatenciaEtapa extends LatenciaBase {
  etapa: string;
}

/** Una ruta HTTP normalizada, por ejemplo `GET /api/v1/skus/:id`. */
export interface LatenciaRuta extends LatenciaBase {
  clave: string;
}

export interface InferenciasDia {
  dia: string;
  n: number;
}

export interface MetricasLatenciaResponse {
  modo: string;
  por_etapa: LatenciaEtapa[];
  por_ruta: LatenciaRuta[];
  inferencias_por_dia: InferenciasDia[];
}

// ---------------------------------------------------------------------------
// F8 — niveles de experiencia y administración
// ---------------------------------------------------------------------------

/** Cifras de promoción P1/P5 leídas de `configuracion.nivel_promocion`. */
export interface NivelPromocion {
  altas: number;
  capturas: number;
  consultas: number;
  amplitud: number;
}

/** Contadores de `nivel_actividad` que disparan la promoción automática. */
export interface ActividadNivel {
  altas: number;
  capturas: number;
  consultas: number;
  correcciones: number;
  actualizado_en: string | null;
}

/** `GET /experience`: nivel persistente, preset de sesión y flags calculados. */
export interface ExperienciaApi {
  nivel: NivelEfectivo;
  promocion: NivelPromocion;
  actividad: ActividadNivel;
  flags: Flags;
}

/** `PUT /experience/preset`: el preset no cambia el nivel persistente. */
export interface PresetResponse {
  preset: NivelExperiencia | null;
  nivel: NivelEfectivo;
  flags: Flags;
}

/** `POST /experience/activity` devuelve la actividad y si hubo promoción. */
export interface ActividadResponse {
  actividad: ActividadNivel;
  nivel: NivelEfectivo;
  promovido: boolean;
  promocion: NivelPromocion;
}

/** Una fila de `GET /experience/history`. */
export interface NivelHistorialItem {
  id: string;
  nivel_anterior: NivelExperiencia;
  nivel_nuevo: NivelExperiencia;
  origen: string;
  rol: string;
  nota: string | null;
  creado_en: string;
}

export interface NivelHistorialResponse {
  historial: NivelHistorialItem[];
}

/** Un formulario de alta guardado (`autoguardados`); no es un borrador de catálogo. */
export interface AutoguardadoApi {
  id: string;
  payload: Record<string, unknown>;
  foto_ids: string[];
  estado: 'abierto' | 'aplicado' | 'descartado';
  creado_en: string;
  actualizado_en: string;
}

export interface AutoguardadoListResponse {
  autoguardados: AutoguardadoApi[];
}

/** Aparato enrolado tal como lo lista `/admin`. */
export interface DispositivoApi {
  id: string;
  etiqueta: string;
  ultimo_uso_en: string | null;
  creada_en: string;
  elevada_hasta: string | null;
}

export interface DispositivosResponse {
  dispositivos: DispositivoApi[];
}

export interface InvitacionApi {
  id: string;
  token: string;
  etiqueta: string;
  expira_en: string;
}

export interface InvitacionResponse {
  invitacion: InvitacionApi;
}

/** Categoría operativa tal como la devuelve `GET /categorias` (F4). */
export interface CategoriaApi {
  id: string;
  parent_id: string | null;
  nombre: string;
  slug: string;
  es_default: boolean;
  activo: boolean;
}

export interface CategoriasResponse {
  categorias: CategoriaApi[];
}

/** Resultado del barrido de mantenimiento (`POST /maintenance/purge`). */
export interface PurgaReportApi {
  modo: 'informe' | 'aplicar';
  sin_base: boolean;
  ciclo: {
    agotados: number;
    purgados: number;
    referencias_borradas: number;
    objetos_borrados: number;
  };
  lotes_borrados: number;
  tmp: {
    candidatas: number;
    capturas_selladas: number;
    filas_borradas: number;
    objetos_borrados: number;
    conservadas: number;
  };
  huerfanos: {
    revisados: boolean;
    encontrados: number;
    borrados: number;
  };
  errores: string[];
}
