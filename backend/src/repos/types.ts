import type {
  CandidatoNivel,
  Decision,
  EstadoCatalogo,
  FeedbackResultado,
  Metricas,
  Motivo,
  Salida,
} from '@stocky/shared';

/** A raw neighbour per level, before scoring. shapeSim is cosine similarity. */
export interface Neighbor {
  nivel: CandidatoNivel;
  ownerId: string;
  productoId: string | null;
  shapeSim: number;
  colorLab: number[] | null;
  /** Medoid of the SKU's active references; feeds the color veto. */
  skuColorLab?: number[] | null;
  codigo?: string | null;
  nombre?: string | null;
}

export interface NeighborSet {
  sku: Neighbor[];
  producto: Neighbor[];
  categoria: Neighbor[];
  totalActivas: number;
}

export interface SearchOptions {
  categoriaId?: string | null;
  topK: number;
  topVecinosPorNivel: number;
}

export interface CandidateRepository {
  search(
    embedding: number[],
    colorLab: number[] | null,
    options: SearchOptions,
  ): Promise<NeighborSet>;
}

export interface SkuRecord {
  id: string;
  producto_id: string;
  estado_catalogo: EstadoCatalogo;
  unidad_id: string;
  precio: number | null;
  costo_referencia: number | null;
}

export interface MovementInput {
  sku_id: string;
  tipo: 'entrada' | 'venta' | 'merma' | 'devolucion' | 'ajuste';
  cantidad: number;
  unidad_id?: string;
  ubicacion_id?: string;
  foto_id?: string;
  client_movimiento_id: string;
  nota?: string;
  /** Only used by `ajuste`. */
  signo?: -1 | 1;
}

export interface MovementRow {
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
  creado_en: Date;
}

export interface MovementResult {
  movement: MovementRow;
  stock: number;
}

export interface InventoryRepository {
  getSku(id: string): Promise<SkuRecord | null>;
  stockOf(skuId: string): Promise<number>;
  findMovementByClientId(clientMovimientoId: string): Promise<MovementRow | null>;
  registerMovement(input: MovementInput): Promise<MovementResult>;
}

export interface CaptureRecord {
  id: string;
  client_captura_id: string;
  decision: Decision;
  motivo: Motivo;
  salida: Salida;
  embedding: number[] | null;
  color_lab: number[] | null;
  scores: unknown;
  metricas: Metricas;
  foto_id: string | null;
  parametros_version: number;
  presentacion_version: number;
  /** F3: p50/p95 por etapa se leen de aqui (GET /metrics/latencies). */
  latencia_ms: unknown | null;
  creado_en: Date;
}

export interface CreateCaptureInput {
  client_captura_id: string;
  decision: Decision;
  motivo: Motivo;
  salida: Salida;
  embedding: number[] | null;
  color_lab: number[] | null;
  scores: unknown;
  metricas: Metricas;
  foto_id: string | null;
  parametros_version: number;
  presentacion_version: number;
  latencia_ms?: unknown;
}

export interface FeedbackRecord {
  id: string;
  captura_id: string;
  resultado: FeedbackResultado;
  sku_id: string | null;
  nota: string | null;
  creado_en: Date;
}

export interface DrilldownRecord {
  id: string;
  captura_id: string;
  categoria_id: string;
  decision: Decision;
  motivo: string | null;
  candidatos: unknown;
  metricas: Metricas | null;
  parametros_version: number;
  creado_en: Date;
}

export interface CaptureRepository {
  create(input: CreateCaptureInput): Promise<CaptureRecord>;
  findByClientId(clientCapturaId: string): Promise<CaptureRecord | null>;
  get(id: string): Promise<CaptureRecord | null>;
  list(limit: number): Promise<CaptureRecord[]>;
  addFeedback(input: {
    captura_id: string;
    resultado: FeedbackResultado;
    sku_id: string | null;
    nota: string | null;
  }): Promise<FeedbackRecord>;
  addDrilldown(input: {
    captura_id: string;
    categoria_id: string;
    decision: Decision;
    motivo: string | null;
    candidatos: unknown;
    metricas: Metricas | null;
    parametros_version: number;
  }): Promise<DrilldownRecord>;
  listPendientes(): Promise<CaptureRecord[]>;
}
