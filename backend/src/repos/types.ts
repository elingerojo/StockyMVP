import type {
  ArchivarProductoResponse,
  ArchivarSkuResponse,
  CandidatoNivel,
  CatalogWriteResult,
  Decision,
  EstadoCatalogo,
  EstadoCicloVida,
  FaltanteKey,
  FeedbackResultado,
  LoteCredencial,
  LoteEstado,
  LoteItemEstado,
  LoteProgresoEvento,
  LoteTipo,
  MergeProductosResponse,
  Metricas,
  Motivo,
  OperacionLote,
  ProductoDetalleResponse,
  Salida,
  SkuDetalle,
  SkuEdicionItem,
  SkuEstadoCambio,
  SkuFichaResponse,
  SkuFotoItem,
  SkuListItem,
  SkuUbicacionItem,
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
  /** Stock de varios SKU en una sola lectura (lista de `GET /skus`). */
  stockOfMany(skuIds: readonly string[]): Promise<Map<string, number>>;
  findMovementByClientId(clientMovimientoId: string): Promise<MovementRow | null>;
  registerMovement(input: MovementInput): Promise<MovementResult>;
  /** Últimos movimientos de un SKU, en orden descendente (ficha F5). */
  listMovements(skuId: string, limit: number): Promise<MovementRow[]>;
}

export interface CaptureRecord {
  id: string;
  client_captura_id: string;
  /** SKU propuesto cuando la salida es E0; nunca identidad confirmada. */
  sku_id: string | null;
  decision: Decision;
  motivo: Motivo;
  salida: Salida;
  embedding: number[] | null;
  color_lab: number[] | null;
  scores: unknown;
  metricas: Metricas;
  foto_id: string | null;
  /** F7: marca de retención; el `CHECK` exige `foto_id` nulo al sellarla. */
  medios_retirados_en: Date | null;
  parametros_version: number;
  presentacion_version: number;
  /** F3: p50/p95 por etapa se leen de aqui (GET /metrics/latencies). */
  latencia_ms: unknown | null;
  /** F6.5: trazabilidad de la captura producida por un lote. */
  lote_item_id: string | null;
  creado_en: Date;
}

/** Filtros de `GET /capturas` (F7). `pendientes` cambia la forma de la lista. */
export interface CaptureListFilters {
  limit: number;
  decision?: Decision | null;
  salida?: Salida | null;
  motivo?: string | null;
}

export interface CreateCaptureInput {
  client_captura_id: string;
  sku_id?: string | null;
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
  /** F6.5: el item del lote que produjo esta captura. */
  lote_item_id?: string | null;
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

/** Un pendiente de triage: la captura derivada, con antigüedad y resolución. */
export interface PendienteTriage extends CaptureRecord {
  derivado_en: Date;
  antiguedad_dias: number;
  medios_retirados: boolean;
  /** Existe un feedback posterior a `derivado` que lo resolvió. */
  resuelto: boolean;
}

export interface CaptureRepository {
  create(input: CreateCaptureInput): Promise<CaptureRecord>;
  findByClientId(clientCapturaId: string): Promise<CaptureRecord | null>;
  get(id: string): Promise<CaptureRecord | null>;
  /** Acepta un limite suelto por compatibilidad; la ruta pasa filtros (F7). */
  list(filters: CaptureListFilters | number): Promise<CaptureRecord[]>;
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
  listPendientes(): Promise<PendienteTriage[]>;
  /** Capturas recientes de un SKU para la ficha (F5). */
  listBySku(skuId: string, limit: number): Promise<CaptureRecord[]>;
}

// ---------------------------------------------------------------------------
// F4 — alta, fotos y almacenamiento
// ---------------------------------------------------------------------------

export interface FotoRecord {
  id: string;
  bucket_key: string;
  miniatura_key: string | null;
  recorte_key: string | null;
  permanente: boolean;
  mime: string;
  ancho: number | null;
  alto: number | null;
  bytes: number | null;
  hash_sha256: string | null;
  creado_en: Date;
}

export interface CreateFotoInput {
  bucket_key: string;
  miniatura_key?: string | null;
  recorte_key?: string | null;
  mime: string;
  ancho?: number | null;
  alto?: number | null;
  bytes?: number | null;
  hash_sha256?: string | null;
}

export interface CategoriaRecord {
  id: string;
  parent_id: string | null;
  nombre: string;
  slug: string;
  es_default: boolean;
  activo: boolean;
}

export interface UnidadRecord {
  id: string;
  codigo: string;
  nombre: string;
  activo: boolean;
}

export interface UbicacionRecord {
  id: string;
  codigo: string;
  nombre: string;
  pasillo: string | null;
  estante: string | null;
  zona: 'fija' | 'temporal';
  activo: boolean;
}

export interface ProductoRecord {
  id: string;
  nombre: string;
  descripcion: string | null;
  categoria_id: string | null;
  estado_catalogo: EstadoCatalogo;
}

export interface SkuDetailRecord extends SkuRecord {
  codigo: string | null;
  atributos: Record<string, unknown>;
  color_hex: string | null;
  color_lab: number[] | null;
  nombre_producto: string;
  categoria_id: string | null;
}

/**
 * Análisis de una foto ya graduada a `catalogo/`. La escritura de la fila de
 * `fotos` la hace el repositorio dentro de la misma transacción.
 */
export interface ReferenceAnalysis {
  fotoId: string;
  /** Nueva clave en `catalogo/`; `null` cuando la foto ya era permanente. */
  catalogoKey: string | null;
  embedding: number[];
  colorLab: number[];
  recorteKey?: string | null;
  calidad?: unknown;
  vista?: 'frontal' | 'detalle' | 'giro_0' | 'giro_6' | 'giro_12' | 'giro_18' | 'otra';
}

export interface NewSkuInput {
  codigo: string | null;
  atributos: Record<string, string | number | boolean>;
  precio: number | null;
  costo_referencia: number | null;
  unidadId: string;
  colorHex: string | null;
  ubicacionIds: string[];
}

export interface CreateProductoRepoInput {
  nombre: string;
  descripcion: string | null;
  categoriaId: string;
  sku: NewSkuInput;
  analyses: ReferenceAnalysis[];
  /** El alta normal promueve cuando está completa; el alta rápida no. */
  promoverSiCompleto: boolean;
}

export interface AddSkuRepoInput {
  productoId: string;
  sku: NewSkuInput;
  analyses: ReferenceAnalysis[];
}

export interface PatchSkuRepoInput {
  precio?: number | null;
  costoReferencia?: number | null;
  atributos?: Record<string, string | number | boolean>;
  unidadId?: string;
  colorHex?: string | null;
  /** Añade imágenes a un BORRADOR; en ACTIVO el handler responde 422. */
  analyses?: ReferenceAnalysis[];
}

export interface SkuListFilters {
  q?: string | null;
  categoriaId?: string | null;
  productoId?: string | null;
  estadoCatalogo?: EstadoCatalogo | null;
  estadoCicloVida?: EstadoCicloVida | null;
  limit: number;
  offset: number;
}

/** El stock no vive aquí: la ruta lo completa con `stockOfMany` (vista `stock_sku`). */
export type SkuListRow = Omit<SkuListItem, 'stock'>;

export interface SkuListResult {
  items: SkuListRow[];
  total: number;
}

export interface PatchProductoRepoInput {
  nombre?: string;
  descripcion?: string | null;
  categoriaId?: string | null;
}

export interface SkuWriteResult {
  sku_id: string;
  estado_catalogo: EstadoCatalogo;
  faltantes: FaltanteKey[];
}

export interface CatalogRepository {
  /** Fila activa de `modelos_vision`; toda referencia nace con este id (I12). */
  activeModelId(): Promise<string | null>;

  createFoto(input: CreateFotoInput): Promise<FotoRecord>;
  getFoto(id: string): Promise<FotoRecord | null>;
  /**
   * D1: ids de `fotos` que siguen existiendo. El autoguardado lo usa al leer para
   * descartar un `foto_id` que el barrido de retención ya borró (I33).
   */
  fotosExistentes(ids: readonly string[]): Promise<Set<string>>;

  getCategoria(id: string): Promise<CategoriaRecord | null>;
  findOrCreateCategoria(nombre: string): Promise<CategoriaRecord>;
  defaultCategoria(): Promise<CategoriaRecord>;
  listCategorias(): Promise<CategoriaRecord[]>;

  getUnidad(id: string): Promise<UnidadRecord | null>;
  defaultUnidad(): Promise<UnidadRecord>;
  listUnidades(): Promise<UnidadRecord[]>;
  createUnidad(input: { codigo: string; nombre: string }): Promise<UnidadRecord>;

  getUbicacion(id: string): Promise<UbicacionRecord | null>;
  findOrCreateUbicacion(nombre: string): Promise<UbicacionRecord>;
  listUbicaciones(): Promise<UbicacionRecord[]>;
  createUbicacion(input: {
    codigo: string;
    nombre: string;
    pasillo?: string | null;
    estante?: string | null;
    zona?: 'fija' | 'temporal';
  }): Promise<UbicacionRecord>;

  getProducto(id: string): Promise<ProductoRecord | null>;
  getSkuDetail(id: string): Promise<SkuDetailRecord | null>;

  createProducto(input: CreateProductoRepoInput): Promise<CatalogWriteResult>;
  addSku(input: AddSkuRepoInput): Promise<CatalogWriteResult>;
  /** Completa un borrador: campos ligeros e imágenes; nunca toca vectores. */
  patchSku(skuId: string, input: PatchSkuRepoInput): Promise<SkuWriteResult>;
  /** Única vía de promoción (00 §9). Calcula `faltantes` con `shared`. */
  promoteSku(skuId: string): Promise<CatalogWriteResult>;
  /** Faltantes que impedirían promover; usado por el alta y por la promoción. */
  faltantesOf(skuId: string): Promise<CatalogWriteResult['faltantes']>;

  // F5 — consulta, edición ligera y ciclo de catálogo.
  listSkus(filters: SkuListFilters): Promise<SkuListResult>;
  getSkuFicha(skuId: string): Promise<Omit<SkuFichaResponse, 'stock' | 'capturas'> | null>;
  listProductos(): Promise<ProductoDetailList>;
  getProductoDetalle(productoId: string): Promise<ProductoDetalleResponse | null>;
  patchProducto(productoId: string, input: PatchProductoRepoInput): Promise<ProductoDetalleResponse['producto']>;
  archiveSku(skuId: string): Promise<ArchivarSkuResponse>;
  archiveProducto(productoId: string): Promise<ArchivarProductoResponse>;
  reactivarProducto(productoId: string): Promise<ProductoDetalleResponse['producto']>;
  mergeProductos(
    productoId: string,
    fusionarIds: readonly string[],
  ): Promise<MergeProductosResponse>;
}

/** Lista de modelos con su estado; `GET /productos` (elevada). */
export interface ProductoDetailList {
  items: ProductoDetalleResponse['producto'][];
  total: number;
}

// ---------------------------------------------------------------------------
// F6.5 — cola de servidor, worker y eventos
// ---------------------------------------------------------------------------

export interface LoteRecord {
  id: string;
  client_lote_id: string;
  tipo: LoteTipo;
  estado: LoteEstado;
  total: number;
  procesados: number;
  exitosos: number;
  fallidos: number;
  credencial: LoteCredencial;
  lote_origen_id: string | null;
  confirmado_en: Date | null;
  creado_en: Date;
  actualizado_en: Date;
}

export interface LoteItemRecord {
  id: string;
  lote_id: string;
  client_item_id: string;
  estado: LoteItemEstado;
  payload: Record<string, unknown>;
  operacion: OperacionLote | null;
  resultado: unknown | null;
  error_code: string | null;
  intentos: number;
  proximo_intento_en: Date;
  creado_en: Date;
  actualizado_en: Date;
}

export interface CreateLoteItemInput {
  client_item_id: string;
  payload: Record<string, unknown>;
}

export interface CreateLoteInput {
  tipo: LoteTipo;
  clientLoteId: string;
  confirmadoEn: Date | null;
  loteOrigenId: string | null;
  credencial: LoteCredencial;
  items: readonly CreateLoteItemInput[];
}

export interface CreateLoteResult {
  lote: LoteRecord;
  /** `false` cuando el `client_lote_id` ya existia: se devuelve el original. */
  created: boolean;
}

/** Un item reclamado por el worker junto con su lote. */
export interface LoteJob {
  lote: LoteRecord;
  item: LoteItemRecord;
}

export interface ReintentoLoteResult {
  lote: LoteRecord;
  reintentados: number;
}

export interface CancelarLoteResult {
  lote: LoteRecord;
  omitidos: number;
}

/**
 * Cola de servidor (I22). Pg implementa `FOR UPDATE SKIP LOCKED`; la version en
 * memoria replica la misma maquina de estados para `verify:fast`.
 */
export interface LoteRepository {
  create(input: CreateLoteInput): Promise<CreateLoteResult>;
  findByClientId(clientLoteId: string): Promise<LoteRecord | null>;
  get(id: string): Promise<LoteRecord | null>;
  list(limit: number): Promise<LoteRecord[]>;
  items(loteId: string): Promise<LoteItemRecord[]>;
  getItem(id: string): Promise<LoteItemRecord | null>;

  /** Reclama el siguiente PENDIENTE vencido, marcandolo PROCESANDO. */
  claimNext(leaseSegundos: number): Promise<LoteJob | null>;
  completeItem(itemId: string, resultado: unknown): Promise<LoteRecord | null>;
  failItem(itemId: string, errorCode: string, maxIntentos: number): Promise<LoteRecord | null>;
  omitirItem(itemId: string, resultado?: unknown): Promise<LoteRecord | null>;
  /** Devuelve a PENDIENTE los `PROCESANDO` cuyo lease vencio (intentos + 1). */
  releaseExpiredLeases(leaseSegundos: number): Promise<number>;

  reintentar(loteId: string, reintentables: readonly string[]): Promise<ReintentoLoteResult | null>;
  cancelar(loteId: string): Promise<CancelarLoteResult | null>;
}

/**
 * Fan-out de progreso. Pg publica con `pg_notify` y escucha un `LISTEN`; la
 * version en memoria entrega en el mismo proceso. Ambos filtran por lote.
 */
export interface LoteEvents {
  publish(evento: LoteProgresoEvento): Promise<void>;
  subscribe(loteId: string, listener: (evento: LoteProgresoEvento) => void): Promise<() => void>;
  close(): Promise<void>;
}

/** Reexports para que los repositorios no dependan de `shared` en cada archivo. */
export type {
  SkuDetalle,
  SkuEdicionItem,
  SkuEstadoCambio,
  SkuFotoItem,
  SkuUbicacionItem,
};
