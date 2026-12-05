import type { Pool, PoolClient } from 'pg';
import type { CandidatoNivel, Metricas } from '@stocky/shared';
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

function toVectorText(values: number[] | null | undefined): string | null {
  if (!values || values.length === 0) return null;
  return `[${values.join(',')}]`;
}

function parseVectorText(text: string | null | undefined): number[] | null {
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) return null;
    return parsed.map((value) => Number(value));
  } catch {
    return null;
  }
}

function toNumberOrNull(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

interface CandidateRow {
  nivel: CandidatoNivel;
  owner_id: string;
  producto_id: string | null;
  shape_sim: number | string;
  color_lab: string | null;
  sku_color_lab: string | null;
  codigo: string | null;
  nombre: string | null;
}

function mapNeighbor(row: CandidateRow): Neighbor {
  return {
    nivel: row.nivel,
    ownerId: row.owner_id,
    productoId: row.producto_id,
    shapeSim: Number(row.shape_sim),
    colorLab: parseVectorText(row.color_lab),
    skuColorLab: parseVectorText(row.sku_color_lab),
    codigo: row.codigo,
    nombre: row.nombre,
  };
}

/** Vector search over `referencias_visuales` with `halfvec` and `<#>`. */
export class PgCandidateRepository implements CandidateRepository {
  constructor(private readonly pool: Pool) {}

  private async queryLevel(
    sql: string,
    embedText: string,
    limit: number,
    categoriaId: string | null,
  ): Promise<Neighbor[]> {
    const result = await this.pool.query<CandidateRow>(sql, [embedText, limit, categoriaId]);
    return result.rows.map(mapNeighbor);
  }

  async search(
    embedding: number[],
    _colorLab: number[] | null,
    options: SearchOptions,
  ): Promise<NeighborSet> {
    const embedText = toVectorText(embedding);
    if (!embedText) {
      throw apiError('VALIDACION', 'embedding vacio');
    }
    const limit = Math.max(1, options.topVecinosPorNivel);
    const categoriaId = options.categoriaId ?? null;

    const skuSql = `
      WITH a AS (SELECT id FROM modelos_vision WHERE activo LIMIT 1)
      SELECT 'SKU' AS nivel, r.sku_id AS owner_id, s.producto_id AS producto_id,
             -(r.embedding <#> $1::halfvec) AS shape_sim,
             r.color_lab::text AS color_lab, s.color_lab::text AS sku_color_lab,
             s.codigo AS codigo, p.nombre AS nombre
        FROM referencias_visuales r
        JOIN a ON r.modelo_vision_id = a.id
        JOIN skus s ON s.id = r.sku_id
        JOIN productos p ON p.id = s.producto_id
       WHERE r.activo AND s.estado_catalogo = 'ACTIVO' AND p.estado_catalogo <> 'ARCHIVADO'
         AND ($3::uuid IS NULL OR p.categoria_id = $3::uuid)
       ORDER BY r.embedding <#> $1::halfvec
       LIMIT $2`;

    const productoSql = `
      WITH a AS (SELECT id FROM modelos_vision WHERE activo LIMIT 1)
      SELECT 'PRODUCTO' AS nivel, r.producto_id AS owner_id, r.producto_id AS producto_id,
             -(r.embedding <#> $1::halfvec) AS shape_sim,
             r.color_lab::text AS color_lab, NULL::text AS sku_color_lab,
             NULL::text AS codigo, p.nombre AS nombre
        FROM referencias_visuales r
        JOIN a ON r.modelo_vision_id = a.id
        JOIN productos p ON p.id = r.producto_id
       WHERE r.activo AND p.estado_catalogo = 'ACTIVO'
         AND ($3::uuid IS NULL OR p.categoria_id = $3::uuid)
       ORDER BY r.embedding <#> $1::halfvec
       LIMIT $2`;

    const categoriaSql = `
      WITH a AS (SELECT id FROM modelos_vision WHERE activo LIMIT 1)
      SELECT 'CATEGORIA' AS nivel, r.categoria_id AS owner_id, NULL::uuid AS producto_id,
             -(r.embedding <#> $1::halfvec) AS shape_sim,
             r.color_lab::text AS color_lab, NULL::text AS sku_color_lab,
             NULL::text AS codigo, c.nombre AS nombre
        FROM referencias_visuales r
        JOIN a ON r.modelo_vision_id = a.id
        JOIN categorias c ON c.id = r.categoria_id
       WHERE r.activo AND c.activo
         AND ($3::uuid IS NULL OR c.id = $3::uuid)
       ORDER BY r.embedding <#> $1::halfvec
       LIMIT $2`;

    const countSql = `
      SELECT count(*)::int AS n
        FROM referencias_visuales r
        JOIN modelos_vision a ON a.id = r.modelo_vision_id AND a.activo
       WHERE r.activo`;

    const [sku, producto, categoria, count] = await Promise.all([
      this.queryLevel(skuSql, embedText, limit, categoriaId),
      this.queryLevel(productoSql, embedText, limit, categoriaId),
      this.queryLevel(categoriaSql, embedText, limit, categoriaId),
      this.pool.query<{ n: number }>(countSql),
    ]);

    return {
      sku,
      producto,
      categoria,
      totalActivas: count.rows[0]?.n ?? 0,
    };
  }
}

interface SkuDbRow {
  id: string;
  producto_id: string;
  estado_catalogo: SkuRecord['estado_catalogo'];
  unidad_id: string;
  precio: string | number | null;
  costo_referencia: string | number | null;
}

interface MovementDbRow {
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
  precio_unitario_momento: string | number | null;
  costo_unitario_momento: string | number | null;
  creado_en: Date;
}

function mapSku(row: SkuDbRow): SkuRecord {
  return {
    id: row.id,
    producto_id: row.producto_id,
    estado_catalogo: row.estado_catalogo,
    unidad_id: row.unidad_id,
    precio: toNumberOrNull(row.precio),
    costo_referencia: toNumberOrNull(row.costo_referencia),
  };
}

function mapMovement(row: MovementDbRow): MovementRow {
  return {
    id: row.id,
    sku_id: row.sku_id,
    tipo: row.tipo,
    cantidad: row.cantidad,
    signo: row.signo,
    unidad_id: row.unidad_id,
    ubicacion_id: row.ubicacion_id,
    foto_id: row.foto_id,
    client_movimiento_id: row.client_movimiento_id,
    nota: row.nota,
    precio_unitario_momento: toNumberOrNull(row.precio_unitario_momento),
    costo_unitario_momento: toNumberOrNull(row.costo_unitario_momento),
    creado_en: row.creado_en,
  };
}

const MOVEMENT_COLUMNS = `id, sku_id, tipo, cantidad, signo, unidad_id, ubicacion_id, foto_id,
  client_movimiento_id, nota, precio_unitario_momento, costo_unitario_momento, creado_en`;

/** Stock ledger: derived stock, row lock on the SKU, idempotent replay. */
export class PgInventoryRepository implements InventoryRepository {
  constructor(private readonly pool: Pool) {}

  async getSku(id: string): Promise<SkuRecord | null> {
    const result = await this.pool.query<SkuDbRow>(
      `SELECT id, producto_id, estado_catalogo, unidad_id, precio, costo_referencia
         FROM skus WHERE id = $1`,
      [id],
    );
    const row = result.rows[0];
    return row ? mapSku(row) : null;
  }

  private async stockWith(client: PoolClient, skuId: string): Promise<number> {
    const result = await client.query<{ stock: number | string }>(
      `SELECT COALESCE(SUM(cantidad * signo), 0)::int AS stock FROM movimientos WHERE sku_id = $1`,
      [skuId],
    );
    return Number(result.rows[0]?.stock ?? 0);
  }

  async stockOf(skuId: string): Promise<number> {
    const result = await this.pool.query<{ stock: number | string }>(
      `SELECT COALESCE(SUM(cantidad * signo), 0)::int AS stock FROM movimientos WHERE sku_id = $1`,
      [skuId],
    );
    return Number(result.rows[0]?.stock ?? 0);
  }

  async stockOfMany(skuIds: readonly string[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (skuIds.length === 0) return out;
    const result = await this.pool.query<{ sku_id: string; stock: number | string }>(
      `SELECT sku_id, COALESCE(SUM(cantidad * signo), 0)::int AS stock
         FROM movimientos
        WHERE sku_id = ANY($1::uuid[])
        GROUP BY sku_id`,
      [skuIds],
    );
    for (const row of result.rows) out.set(row.sku_id, Number(row.stock));
    for (const id of skuIds) if (!out.has(id)) out.set(id, 0);
    return out;
  }

  async listMovements(skuId: string, limit: number): Promise<MovementRow[]> {
    const result = await this.pool.query<MovementDbRow>(
      `SELECT ${MOVEMENT_COLUMNS} FROM movimientos
        WHERE sku_id = $1
        ORDER BY creado_en DESC
        LIMIT $2`,
      [skuId, limit],
    );
    return result.rows.map(mapMovement);
  }

  async findMovementByClientId(clientMovimientoId: string): Promise<MovementRow | null> {
    const result = await this.pool.query<MovementDbRow>(
      `SELECT ${MOVEMENT_COLUMNS} FROM movimientos WHERE client_movimiento_id = $1`,
      [clientMovimientoId],
    );
    const row = result.rows[0];
    return row ? mapMovement(row) : null;
  }

  async registerMovement(input: MovementInput): Promise<MovementResult> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const existing = await client.query<MovementDbRow>(
        `SELECT ${MOVEMENT_COLUMNS} FROM movimientos WHERE client_movimiento_id = $1`,
        [input.client_movimiento_id],
      );
      const existingRow = existing.rows[0];
      if (existingRow) {
        const stock = await this.stockWith(client, existingRow.sku_id);
        await client.query('COMMIT');
        return { movement: mapMovement(existingRow), stock };
      }

      const skuResult = await client.query<SkuDbRow>(
        `SELECT id, producto_id, estado_catalogo, unidad_id, precio, costo_referencia
           FROM skus WHERE id = $1 FOR UPDATE`,
        [input.sku_id],
      );
      const skuRow = skuResult.rows[0];
      if (!skuRow) throw apiError('REFERENCIA_INEXISTENTE');
      if (skuRow.estado_catalogo !== 'ACTIVO') throw apiError('SKU_NO_ACTIVO');

      const stock = await this.stockWith(client, input.sku_id);
      const signo = signoForTipo(input.tipo, input.signo);
      const next = stock + input.cantidad * signo;
      if (next < 0) throw apiError('STOCK_INSUFICIENTE');

      const inserted = await client.query<MovementDbRow>(
        `INSERT INTO movimientos
           (sku_id, tipo, cantidad, signo, unidad_id, ubicacion_id, foto_id,
            client_movimiento_id, nota, precio_unitario_momento, costo_unitario_momento)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING ${MOVEMENT_COLUMNS}`,
        [
          input.sku_id,
          input.tipo,
          input.cantidad,
          signo,
          input.unidad_id ?? skuRow.unidad_id,
          input.ubicacion_id ?? null,
          input.foto_id ?? null,
          input.client_movimiento_id,
          input.nota ?? null,
          skuRow.precio,
          skuRow.costo_referencia,
        ],
      );
      const insertedRow = inserted.rows[0];
      if (!insertedRow) throw new Error('registerMovement: insert returned no row');

      await client.query('COMMIT');
      return { movement: mapMovement(insertedRow), stock: next };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}

interface CaptureDbRow {
  id: string;
  client_captura_id: string;
  sku_id: string | null;
  decision: CaptureRecord['decision'];
  motivo: CaptureRecord['motivo'];
  salida: CaptureRecord['salida'];
  embedding: string | null;
  color_lab: string | null;
  scores: unknown;
  metricas: Metricas;
  foto_id: string | null;
  medios_retirados_en: Date | null;
  parametros_version: number;
  presentacion_version: number;
  latencia_ms: unknown;
  lote_item_id: string | null;
  creado_en: Date;
}

interface PendienteDbRow extends CaptureDbRow {
  derivado_en: Date;
  antiguedad_dias: number | string;
  medios_retirados: boolean;
  resuelto: boolean;
}

const CAPTURE_COLUMNS = `id, client_captura_id, sku_id, decision, motivo, salida, embedding::text AS embedding,
  color_lab::text AS color_lab, scores, metricas, foto_id, medios_retirados_en, parametros_version,
  presentacion_version, latencia_ms, lote_item_id, creado_en`;

function mapCapture(row: CaptureDbRow): CaptureRecord {
  return {
    id: row.id,
    client_captura_id: row.client_captura_id,
    sku_id: row.sku_id,
    decision: row.decision,
    motivo: row.motivo,
    salida: row.salida,
    embedding: parseVectorText(row.embedding),
    color_lab: parseVectorText(row.color_lab),
    scores: row.scores,
    metricas: row.metricas,
    foto_id: row.foto_id,
    medios_retirados_en: row.medios_retirados_en,
    parametros_version: row.parametros_version,
    presentacion_version: row.presentacion_version,
    latencia_ms: row.latencia_ms,
    lote_item_id: row.lote_item_id,
    creado_en: row.creado_en,
  };
}

export class PgCaptureRepository implements CaptureRepository {
  constructor(private readonly pool: Pool) {}

  async create(input: CreateCaptureInput): Promise<CaptureRecord> {
    const existing = await this.findByClientId(input.client_captura_id);
    if (existing) return existing;
    try {
      const result = await this.pool.query<CaptureDbRow>(
        `INSERT INTO capturas
           (client_captura_id, sku_id, decision, motivo, salida, embedding, color_lab, scores,
            metricas, foto_id, parametros_version, presentacion_version, latencia_ms,
            lote_item_id)
         VALUES ($1, $2, $3, $4, $5, $6::halfvec, $7::vector, $8::jsonb, $9::jsonb, $10, $11,
                 $12, $13::jsonb, $14)
         RETURNING ${CAPTURE_COLUMNS}`,
        [
          input.client_captura_id,
          input.sku_id ?? null,
          input.decision,
          input.motivo,
          input.salida,
          toVectorText(input.embedding),
          toVectorText(input.color_lab),
          JSON.stringify(input.scores ?? []),
          JSON.stringify(input.metricas),
          input.foto_id,
          input.parametros_version,
          input.presentacion_version,
          input.latencia_ms === undefined ? null : JSON.stringify(input.latencia_ms),
          input.lote_item_id ?? null,
        ],
      );
      const row = result.rows[0];
      if (!row) throw new Error('create capture: insert returned no row');
      return mapCapture(row);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === '23505') {
        const replay = await this.findByClientId(input.client_captura_id);
        if (replay) return replay;
      }
      throw error;
    }
  }

  async findByClientId(clientCapturaId: string): Promise<CaptureRecord | null> {
    const result = await this.pool.query<CaptureDbRow>(
      `SELECT ${CAPTURE_COLUMNS} FROM capturas WHERE client_captura_id = $1`,
      [clientCapturaId],
    );
    const row = result.rows[0];
    return row ? mapCapture(row) : null;
  }

  async get(id: string): Promise<CaptureRecord | null> {
    const result = await this.pool.query<CaptureDbRow>(
      `SELECT ${CAPTURE_COLUMNS} FROM capturas WHERE id = $1`,
      [id],
    );
    const row = result.rows[0];
    return row ? mapCapture(row) : null;
  }

  async list(filters: CaptureListFilters | number): Promise<CaptureRecord[]> {
    const parsed: CaptureListFilters =
      typeof filters === 'number' ? { limit: filters } : filters;
    const values: unknown[] = [];
    const where: string[] = [];
    if (parsed.decision) {
      values.push(parsed.decision);
      where.push(`decision = $${values.length}`);
    }
    if (parsed.salida) {
      values.push(parsed.salida);
      where.push(`salida = $${values.length}`);
    }
    if (parsed.motivo) {
      values.push(parsed.motivo);
      where.push(`motivo = $${values.length}`);
    }
    values.push(parsed.limit);
    const result = await this.pool.query<CaptureDbRow>(
      `SELECT ${CAPTURE_COLUMNS} FROM capturas
        ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
        ORDER BY creado_en DESC LIMIT $${values.length}`,
      values,
    );
    return result.rows.map(mapCapture);
  }

  async addFeedback(input: {
    captura_id: string;
    resultado: FeedbackRecord['resultado'];
    sku_id: string | null;
    nota: string | null;
  }): Promise<FeedbackRecord> {
    const result = await this.pool.query<FeedbackRecord>(
      `INSERT INTO captura_feedback (captura_id, resultado, sku_id, nota)
       VALUES ($1, $2, $3, $4)
       RETURNING id, captura_id, resultado, sku_id, nota, creado_en`,
      [input.captura_id, input.resultado, input.sku_id, input.nota],
    );
    const row = result.rows[0];
    if (!row) throw new Error('addFeedback: insert returned no row');
    return row;
  }

  async addDrilldown(input: {
    captura_id: string;
    categoria_id: string;
    decision: DrilldownRecord['decision'];
    motivo: string | null;
    candidatos: unknown;
    metricas: Metricas | null;
    parametros_version: number;
  }): Promise<DrilldownRecord> {
    const result = await this.pool.query<DrilldownRecord>(
      `INSERT INTO captura_drilldowns
         (captura_id, categoria_id, decision, motivo, candidatos, metricas, parametros_version)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)
       RETURNING id, captura_id, categoria_id, decision, motivo, candidatos, metricas,
                 parametros_version, creado_en`,
      [
        input.captura_id,
        input.categoria_id,
        input.decision,
        input.motivo,
        JSON.stringify(input.candidatos ?? []),
        input.metricas ? JSON.stringify(input.metricas) : null,
        input.parametros_version,
      ],
    );
    const row = result.rows[0];
    if (!row) throw new Error('addDrilldown: insert returned no row');
    return row;
  }

  async listBySku(skuId: string, limit: number): Promise<CaptureRecord[]> {
    const result = await this.pool.query<CaptureDbRow>(
      `SELECT ${CAPTURE_COLUMNS} FROM capturas
        WHERE sku_id = $1
        ORDER BY creado_en DESC
        LIMIT $2`,
      [skuId, limit],
    );
    return result.rows.map(mapCapture);
  }

  /**
   * F7: un pendiente no es identidad. La consulta conserva la decisión original
   * y marca si un feedback posterior lo resolvió; no reescribe `capturas`.
   */
  async listPendientes(): Promise<PendienteTriage[]> {
    const result = await this.pool.query<PendienteDbRow>(
      `SELECT c.*, d.derivado_en,
              GREATEST(0, floor(extract(epoch FROM (now() - d.derivado_en)) / 86400))::int
                AS antiguedad_dias,
              (c.medios_retirados_en IS NOT NULL) AS medios_retirados,
              EXISTS (
                SELECT 1 FROM captura_feedback f2
                 WHERE f2.captura_id = c.id
                   AND f2.resultado <> 'derivado'
                   AND f2.creado_en > d.derivado_en
              ) AS resuelto
         FROM (SELECT ${CAPTURE_COLUMNS} FROM capturas) c
         JOIN LATERAL (
           SELECT f.creado_en AS derivado_en
             FROM captura_feedback f
            WHERE f.captura_id = c.id AND f.resultado = 'derivado'
            ORDER BY f.creado_en DESC
            LIMIT 1
         ) d ON true
        ORDER BY d.derivado_en DESC`,
    );
    return result.rows.map((row) => ({
      ...mapCapture(row),
      derivado_en: row.derivado_en,
      antiguedad_dias: Number(row.antiguedad_dias),
      medios_retirados: row.medios_retirados === true,
      resuelto: row.resuelto === true,
    }));
  }
}
