import type {
  CandidatoNivel,
  Decision,
  EstadoCatalogo,
  EstadoCicloVida,
  FeedbackResultado,
  FaltanteKey,
  Motivo,
  NivelExperiencia,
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
