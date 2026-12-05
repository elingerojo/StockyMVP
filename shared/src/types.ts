import type {
  CandidatoNivel,
  Decision,
  EstadoCatalogo,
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
