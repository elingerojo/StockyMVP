import { randomUUID } from 'node:crypto';
import { cosineSimilarity } from '@stocky/shared';
import type { CandidatoNivel, EstadoCatalogo } from '@stocky/shared';
import { apiError } from '../errors';
import { signoForTipo } from './signo';
import type {
  CandidateRepository,
  CaptureListFilters,
  CaptureRecord,
  CaptureRepository,
  CreateCaptureInput,
  DrilldownRecord,
  FeedbackRecord,
  InventoryRepository,
  MovementInput,
  MovementResult,
  MovementRow,
  Neighbor,
  NeighborSet,
  PendienteTriage,
  SearchOptions,
  SkuRecord,
} from './types';

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

interface RefRecord {
  nivel: CandidatoNivel;
  ownerId: string;
  productoId: string | null;
  categoriaId: string | null;
  estadoCatalogo: EstadoCatalogo;
  embedding: number[];
  colorLab: number[] | null;
  skuColorLab: number[] | null;
  codigo: string | null;
  nombre: string | null;
}

export interface SeedRef {
  nivel: CandidatoNivel;
  ownerId: string;
  productoId?: string | null;
  categoriaId?: string | null;
  estadoCatalogo?: EstadoCatalogo;
  embedding: number[];
  colorLab?: number[] | null;
  skuColorLab?: number[] | null;
  codigo?: string | null;
  nombre?: string | null;
}

/**
 * Deterministic in-memory candidate search for the thin local environment.
 * Callers only seed references whose owner is ACTIVO; a BORRADOR must never be
 * seeded here, mirroring the universe filter (I27).
 */
export class FakeCandidateRepository implements CandidateRepository {
  private refs: RefRecord[] = [];

  seed(refs: SeedRef[]): void {
    for (const ref of refs) {
      this.refs.push({
        nivel: ref.nivel,
        ownerId: ref.ownerId,
        productoId: ref.productoId ?? null,
        categoriaId: ref.categoriaId ?? null,
        estadoCatalogo: ref.estadoCatalogo ?? 'ACTIVO',
        embedding: ref.embedding,
        colorLab: ref.colorLab ?? null,
        skuColorLab: ref.skuColorLab ?? null,
        codigo: ref.codigo ?? null,
        nombre: ref.nombre ?? null,
      });
    }
  }

  seedSku(ref: Omit<SeedRef, 'nivel' | 'ownerId'> & { skuId: string }): void {
    this.seed([
      {
        nivel: 'SKU',
        ownerId: ref.skuId,
        productoId: ref.productoId ?? null,
        categoriaId: ref.categoriaId ?? null,
        embedding: ref.embedding,
        colorLab: ref.colorLab ?? null,
        skuColorLab: ref.skuColorLab ?? ref.colorLab ?? null,
        codigo: ref.codigo ?? null,
        nombre: ref.nombre ?? null,
      },
    ]);
  }

  seedProducto(ref: Omit<SeedRef, 'nivel' | 'ownerId'> & { productoId: string }): void {
    this.seed([
      {
        nivel: 'PRODUCTO',
        ownerId: ref.productoId,
        productoId: ref.productoId,
        categoriaId: ref.categoriaId ?? null,
        embedding: ref.embedding,
        colorLab: ref.colorLab ?? null,
        skuColorLab: null,
        codigo: null,
        nombre: ref.nombre ?? null,
      },
    ]);
  }

  seedCategoria(ref: Omit<SeedRef, 'nivel' | 'ownerId'> & { categoriaId: string }): void {
    this.seed([
      {
        nivel: 'CATEGORIA',
        ownerId: ref.categoriaId,
        productoId: null,
        categoriaId: ref.categoriaId,
        embedding: ref.embedding,
        colorLab: ref.colorLab ?? null,
        skuColorLab: null,
        codigo: null,
        nombre: ref.nombre ?? null,
      },
    ]);
  }

  async search(
    embedding: number[],
    _colorLab: number[] | null,
    options: SearchOptions,
  ): Promise<NeighborSet> {
    // I27: only ACTIVO owners enter the universe; a BORRADOR never appears.
    const activos = this.refs.filter((ref) => ref.estadoCatalogo === 'ACTIVO');
    const filtered = options.categoriaId
      ? activos.filter((ref) => ref.categoriaId === options.categoriaId)
      : activos;

    const scored = filtered.map((ref) => ({
      ref,
      shapeSim: clamp01(cosineSimilarity(embedding, ref.embedding)),
    }));

    const pick = (nivel: CandidatoNivel): Neighbor[] =>
      scored
        .filter((item) => item.ref.nivel === nivel)
        .sort((a, b) => b.shapeSim - a.shapeSim)
        .slice(0, options.topVecinosPorNivel)
        .map((item) => ({
          nivel: item.ref.nivel,
          ownerId: item.ref.ownerId,
          productoId: item.ref.productoId,
          shapeSim: item.shapeSim,
          colorLab: item.ref.colorLab,
          skuColorLab: item.ref.skuColorLab,
          codigo: item.ref.codigo,
          nombre: item.ref.nombre,
        }));

    return {
      sku: pick('SKU'),
      producto: pick('PRODUCTO'),
      categoria: pick('CATEGORIA'),
      totalActivas: activos.length,
    };
  }
}

export class FakeInventoryRepository implements InventoryRepository {
  private readonly skus = new Map<string, SkuRecord>();
  private readonly movements: MovementRow[] = [];

  /**
   * El entorno delgado separa catálogo e inventario; cuando no hay Postgres
   * compartido, el inventario consulta el catálogo para conocer el SKU.
   */
  constructor(private readonly lookup?: (id: string) => Promise<SkuRecord | null>) {}

  seedSku(record: SkuRecord): void {
    this.skus.set(record.id, record);
  }

  private async resolveSku(id: string): Promise<SkuRecord | null> {
    const local = this.skus.get(id);
    if (local) return local;
    if (!this.lookup) return null;
    return this.lookup(id);
  }

  async getSku(id: string): Promise<SkuRecord | null> {
    return this.resolveSku(id);
  }

  async stockOf(skuId: string): Promise<number> {
    return this.movements
      .filter((movement) => movement.sku_id === skuId)
      .reduce((total, movement) => total + movement.cantidad * movement.signo, 0);
  }

  async stockOfMany(skuIds: readonly string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    for (const id of skuIds) out.set(id, 0);
    for (const movement of this.movements) {
      if (!out.has(movement.sku_id)) continue;
      out.set(
        movement.sku_id,
        (out.get(movement.sku_id) ?? 0) + movement.cantidad * movement.signo,
      );
    }
    return out;
  }

  async listMovements(skuId: string, limit: number): Promise<MovementRow[]> {
    return this.movements
      .filter((movement) => movement.sku_id === skuId)
      .sort((a, b) => b.creado_en.getTime() - a.creado_en.getTime())
      .slice(0, limit);
  }

  async findMovementByClientId(clientMovimientoId: string): Promise<MovementRow | null> {
    return (
      this.movements.find((movement) => movement.client_movimiento_id === clientMovimientoId) ?? null
    );
  }

  async registerMovement(input: MovementInput): Promise<MovementResult> {
    const existing = await this.findMovementByClientId(input.client_movimiento_id);
    if (existing) {
      return { movement: existing, stock: await this.stockOf(existing.sku_id) };
    }

    const sku = await this.resolveSku(input.sku_id);
    if (!sku) throw apiError('REFERENCIA_INEXISTENTE');
    if (sku.estado_catalogo !== 'ACTIVO') throw apiError('SKU_NO_ACTIVO');

    const signo = signoForTipo(input.tipo, input.signo);
    const stock = await this.stockOf(input.sku_id);
    const next = stock + input.cantidad * signo;
    if (next < 0) throw apiError('STOCK_INSUFICIENTE');

    const movement: MovementRow = {
      id: randomUUID(),
      sku_id: input.sku_id,
      tipo: input.tipo,
      cantidad: input.cantidad,
      signo,
      unidad_id: input.unidad_id ?? sku.unidad_id,
      ubicacion_id: input.ubicacion_id ?? null,
      foto_id: input.foto_id ?? null,
      client_movimiento_id: input.client_movimiento_id,
      nota: input.nota ?? null,
      precio_unitario_momento: sku.precio,
      costo_unitario_momento: sku.costo_referencia,
      creado_en: new Date(),
    };
    this.movements.push(movement);
    return { movement, stock: next };
  }
}

export class MemoryCaptureRepository implements CaptureRepository {
  private readonly captures = new Map<string, CaptureRecord>();
  private readonly byClient = new Map<string, string>();
  private readonly feedbacks: FeedbackRecord[] = [];
  private readonly drilldowns: DrilldownRecord[] = [];

  async create(input: CreateCaptureInput): Promise<CaptureRecord> {
    const existingId = this.byClient.get(input.client_captura_id);
    if (existingId) {
      const existing = this.captures.get(existingId);
      if (existing) return existing;
    }
    const record: CaptureRecord = {
      ...input,
      id: randomUUID(),
      sku_id: input.sku_id ?? null,
      lote_item_id: input.lote_item_id ?? null,
      medios_retirados_en: null,
      creado_en: new Date(),
      latencia_ms: input.latencia_ms ?? null,
    };
    this.captures.set(record.id, record);
    this.byClient.set(record.client_captura_id, record.id);
    return record;
  }

  async findByClientId(clientCapturaId: string): Promise<CaptureRecord | null> {
    const id = this.byClient.get(clientCapturaId);
    return id ? this.captures.get(id) ?? null : null;
  }

  async get(id: string): Promise<CaptureRecord | null> {
    return this.captures.get(id) ?? null;
  }

  async list(filters: CaptureListFilters | number): Promise<CaptureRecord[]> {
    const parsed: CaptureListFilters =
      typeof filters === 'number' ? { limit: filters } : filters;
    return [...this.captures.values()]
      .filter((capture) => {
        if (parsed.decision && capture.decision !== parsed.decision) return false;
        if (parsed.salida && capture.salida !== parsed.salida) return false;
        if (parsed.motivo && capture.motivo !== parsed.motivo) return false;
        return true;
      })
      .sort((a, b) => b.creado_en.getTime() - a.creado_en.getTime())
      .slice(0, parsed.limit);
  }

  async addFeedback(input: {
    captura_id: string;
    resultado: FeedbackRecord['resultado'];
    sku_id: string | null;
    nota: string | null;
  }): Promise<FeedbackRecord> {
    const record: FeedbackRecord = {
      id: randomUUID(),
      captura_id: input.captura_id,
      resultado: input.resultado,
      sku_id: input.sku_id,
      nota: input.nota,
      creado_en: new Date(),
    };
    this.feedbacks.push(record);
    return record;
  }

  async addDrilldown(input: {
    captura_id: string;
    categoria_id: string;
    decision: DrilldownRecord['decision'];
    motivo: string | null;
    candidatos: unknown;
    metricas: DrilldownRecord['metricas'];
    parametros_version: number;
  }): Promise<DrilldownRecord> {
    const record: DrilldownRecord = {
      id: randomUUID(),
      creado_en: new Date(),
      ...input,
    };
    this.drilldowns.push(record);
    return record;
  }

  /**
   * `capturas.sku_id` se llena al confirmar la identidad; hasta F7 ninguna
   * captura de este entorno delgado lo tiene, así que la ficha muestra vacío.
   */
  async listBySku(_skuId: string, _limit: number): Promise<CaptureRecord[]> {
    return [];
  }

  /**
   * F7: la cola de triage conserva la captura original. Un feedback posterior a
   * `derivado` la marca resuelta; nada reescribe la fila de `capturas` (I29).
   */
  async listPendientes(): Promise<PendienteTriage[]> {
    const out: PendienteTriage[] = [];
    const ahora = Date.now();
    for (const capture of this.captures.values()) {
      const feedbacks = this.feedbacks.filter((feedback) => feedback.captura_id === capture.id);
      const derivado = feedbacks
        .filter((feedback) => feedback.resultado === 'derivado')
        .sort((a, b) => b.creado_en.getTime() - a.creado_en.getTime())[0];
      if (!derivado) continue;
      const resuelto = feedbacks.some(
        (feedback) =>
          feedback.resultado !== 'derivado' &&
          feedback.creado_en.getTime() > derivado.creado_en.getTime(),
      );
      out.push({
        ...capture,
        derivado_en: derivado.creado_en,
        antiguedad_dias: Math.max(
          0,
          Math.floor((ahora - derivado.creado_en.getTime()) / 86_400_000),
        ),
        medios_retirados: capture.medios_retirados_en !== null,
        resuelto,
      });
    }
    return out.sort((a, b) => b.derivado_en.getTime() - a.derivado_en.getTime());
  }

  drilldownsOf(capturaId: string): DrilldownRecord[] {
    return this.drilldowns.filter((drilldown) => drilldown.captura_id === capturaId);
  }
}
