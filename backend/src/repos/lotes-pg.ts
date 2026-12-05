import type { Pool, PoolClient } from 'pg';
import { loteItemReintenta } from '@stocky/shared';
import type {
  CancelarLoteResult,
  CreateLoteInput,
  CreateLoteResult,
  LoteItemRecord,
  LoteJob,
  LoteRecord,
  LoteRepository,
  ReintentoLoteResult,
} from './types';

const CANAL = 'lote_eventos';

interface LoteDbRow {
  id: string;
  client_lote_id: string;
  tipo: LoteRecord['tipo'];
  estado: LoteRecord['estado'];
  total: number;
  procesados: number;
  exitosos: number;
  fallidos: number;
  credencial: LoteRecord['credencial'];
  lote_origen_id: string | null;
  confirmado_en: Date | null;
  creado_en: Date;
  actualizado_en: Date;
}

interface LoteItemDbRow {
  id: string;
  lote_id: string;
  client_item_id: string;
  estado: LoteItemRecord['estado'];
  payload: Record<string, unknown>;
  resultado: unknown | null;
  error_code: string | null;
  intentos: number;
  proximo_intento_en: Date;
  creado_en: Date;
  actualizado_en: Date;
}

const LOTE_COLUMNS = `id, client_lote_id, tipo, estado, total, procesados, exitosos, fallidos,
  credencial, lote_origen_id, confirmado_en, creado_en, actualizado_en`;

const ITEM_COLUMNS = `id, lote_id, client_item_id, estado, payload, resultado, error_code,
  intentos, proximo_intento_en, creado_en, actualizado_en`;

/**
 * En `UPDATE ... FROM next`, `id` existe en la tabla y en la CTE: el RETURNING
 * debe calificar la tabla o PostgreSQL responde `column reference "id" is
 * ambiguous`. Solo `claimNext` usa el `UPDATE ... FROM`.
 */
const ITEM_COLUMNS_QUALIFIED = ITEM_COLUMNS.split(',')
  .map((column) => `i.${column.trim()}`)
  .join(', ');

function mapLote(row: LoteDbRow): LoteRecord {
  return { ...row };
}

function mapItem(row: LoteItemDbRow): LoteItemRecord {
  const operacion = typeof row.payload?.operacion === 'string' ? row.payload.operacion : null;
  return {
    ...row,
    payload: row.payload ?? {},
    operacion: operacion as LoteItemRecord['operacion'],
  };
}

function eventoDe(lote: LoteRecord): string {
  return JSON.stringify({
    lote_id: lote.id,
    estado: lote.estado,
    total: lote.total,
    procesados: lote.procesados,
    exitosos: lote.exitosos,
    fallidos: lote.fallidos,
    actualizado_en: lote.actualizado_en.toISOString(),
  });
}

async function notificar(client: PoolClient, lote: LoteRecord): Promise<void> {
  await client.query(`SELECT pg_notify($1, $2)`, [CANAL, eventoDe(lote)]);
}

/** Recalcula contadores y estado de cierre en la misma transaccion. */
async function recalcular(client: PoolClient, loteId: string): Promise<LoteRecord | null> {
  const result = await client.query<LoteDbRow>(
    `UPDATE lotes l
        SET procesados = s.procesados,
            exitosos = s.exitosos,
            fallidos = s.fallidos,
            estado = CASE
              WHEN l.estado = 'CANCELADO' THEN 'CANCELADO'
              WHEN s.procesados = l.total AND s.fallidos = l.total THEN 'FALLIDO'
              WHEN s.procesados = l.total AND s.fallidos = 0 THEN 'COMPLETADO'
              WHEN s.procesados = l.total THEN 'PARCIAL'
              ELSE 'PROCESANDO'
            END,
            actualizado_en = now()
       FROM (
         SELECT count(*) FILTER (WHERE estado IN ('OK','ERROR','OMITIDO'))::int AS procesados,
                count(*) FILTER (WHERE estado = 'OK')::int AS exitosos,
                count(*) FILTER (WHERE estado = 'ERROR')::int AS fallidos
           FROM lote_items WHERE lote_id = $1
       ) s
      WHERE l.id = $1
      RETURNING ${LOTE_COLUMNS}`,
    [loteId],
  );
  const row = result.rows[0];
  return row ? mapLote(row) : null;
}

/**
 * Cola de servidor sobre Postgres (I22): `FOR UPDATE SKIP LOCKED`, un item por
 * transaccion y `pg_notify` para el fan-out SSE. Sin broker externo.
 */
export class PgLoteRepository implements LoteRepository {
  constructor(private readonly pool: Pool) {}

  async create(input: CreateLoteInput): Promise<CreateLoteResult> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const inserted = await client.query<LoteDbRow>(
        `INSERT INTO lotes
           (client_lote_id, tipo, estado, total, credencial, lote_origen_id, confirmado_en)
         VALUES ($1, $2, 'PENDIENTE', $3, $4, $5, $6)
         ON CONFLICT (client_lote_id) DO NOTHING
         RETURNING ${LOTE_COLUMNS}`,
        [
          input.clientLoteId,
          input.tipo,
          input.items.length,
          input.credencial,
          input.loteOrigenId,
          input.confirmadoEn,
        ],
      );
      const row = inserted.rows[0];
      if (!row) {
        const existing = await client.query<LoteDbRow>(
          `SELECT ${LOTE_COLUMNS} FROM lotes WHERE client_lote_id = $1`,
          [input.clientLoteId],
        );
        await client.query('COMMIT');
        const found = existing.rows[0];
        if (!found) throw new Error('create lote: conflicto sin fila existente');
        return { lote: mapLote(found), created: false };
      }
      for (const item of input.items) {
        await client.query(
          `INSERT INTO lote_items (lote_id, client_item_id, payload)
           VALUES ($1, $2, $3::jsonb)`,
          [row.id, item.client_item_id, JSON.stringify(item.payload)],
        );
      }
      const lote = mapLote(row);
      await notificar(client, lote);
      await client.query('COMMIT');
      return { lote, created: true };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async findByClientId(clientLoteId: string): Promise<LoteRecord | null> {
    const result = await this.pool.query<LoteDbRow>(
      `SELECT ${LOTE_COLUMNS} FROM lotes WHERE client_lote_id = $1`,
      [clientLoteId],
    );
    const row = result.rows[0];
    return row ? mapLote(row) : null;
  }

  async get(id: string): Promise<LoteRecord | null> {
    const result = await this.pool.query<LoteDbRow>(
      `SELECT ${LOTE_COLUMNS} FROM lotes WHERE id = $1`,
      [id],
    );
    const row = result.rows[0];
    return row ? mapLote(row) : null;
  }

  async list(limit: number): Promise<LoteRecord[]> {
    const result = await this.pool.query<LoteDbRow>(
      `SELECT ${LOTE_COLUMNS} FROM lotes ORDER BY creado_en DESC LIMIT $1`,
      [limit],
    );
    return result.rows.map(mapLote);
  }

  async items(loteId: string): Promise<LoteItemRecord[]> {
    const result = await this.pool.query<LoteItemDbRow>(
      `SELECT ${ITEM_COLUMNS} FROM lote_items
        WHERE lote_id = $1
        ORDER BY creado_en ASC`,
      [loteId],
    );
    return result.rows.map(mapItem);
  }

  async getItem(id: string): Promise<LoteItemRecord | null> {
    const result = await this.pool.query<LoteItemDbRow>(
      `SELECT ${ITEM_COLUMNS} FROM lote_items WHERE id = $1`,
      [id],
    );
    const row = result.rows[0];
    return row ? mapItem(row) : null;
  }

  async claimNext(_leaseSegundos: number): Promise<LoteJob | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const claimed = await client.query<LoteItemDbRow>(
        `WITH next AS (
           SELECT i.id
             FROM lote_items i
             JOIN lotes l ON l.id = i.lote_id
            WHERE i.estado = 'PENDIENTE'
              AND i.proximo_intento_en <= now()
              AND l.estado IN ('PENDIENTE', 'PROCESANDO', 'PARCIAL')
            ORDER BY i.creado_en ASC
            FOR UPDATE OF i SKIP LOCKED
            LIMIT 1
         )
         UPDATE lote_items i
            SET estado = 'PROCESANDO', intentos = i.intentos + 1, actualizado_en = now()
           FROM next
          WHERE i.id = next.id
          RETURNING ${ITEM_COLUMNS_QUALIFIED}`,
      );
      const itemRow = claimed.rows[0];
      if (!itemRow) {
        await client.query('COMMIT');
        return null;
      }
      let loteRow = (
        await client.query<LoteDbRow>(`SELECT ${LOTE_COLUMNS} FROM lotes WHERE id = $1`, [
          itemRow.lote_id,
        ])
      ).rows[0];
      if (!loteRow) {
        await client.query('ROLLBACK');
        return null;
      }
      let lote = mapLote(loteRow);
      if (lote.estado === 'PENDIENTE') {
        const actualizado = (
          await client.query<LoteDbRow>(
            `UPDATE lotes SET estado = 'PROCESANDO', actualizado_en = now()
              WHERE id = $1 RETURNING ${LOTE_COLUMNS}`,
            [lote.id],
          )
        ).rows[0];
        if (actualizado) lote = mapLote(actualizado);
        await notificar(client, lote);
      }
      await client.query('COMMIT');
      return { lote, item: mapItem(itemRow) };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async completeItem(itemId: string, resultado: unknown): Promise<LoteRecord | null> {
    return this.cerrarItem(
      itemId,
      `UPDATE lote_items
          SET estado = 'OK', resultado = $2::jsonb, error_code = NULL, actualizado_en = now()
        WHERE id = $1`,
      [itemId, JSON.stringify(resultado ?? null)],
    );
  }

  async omitirItem(itemId: string, resultado?: unknown): Promise<LoteRecord | null> {
    return this.cerrarItem(
      itemId,
      `UPDATE lote_items
          SET estado = 'OMITIDO', error_code = NULL,
              resultado = COALESCE($2::jsonb, resultado), actualizado_en = now()
        WHERE id = $1`,
      [itemId, resultado === undefined ? null : JSON.stringify(resultado)],
    );
  }

  private async cerrarItem(
    itemId: string,
    sql: string,
    params: unknown[],
  ): Promise<LoteRecord | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const updated = await client.query<LoteItemDbRow>(`${sql} RETURNING ${ITEM_COLUMNS}`, params);
      const item = updated.rows[0];
      if (!item) {
        await client.query('ROLLBACK');
        return null;
      }
      const lote = await recalcular(client, item.lote_id);
      if (lote) await notificar(client, lote);
      await client.query('COMMIT');
      return lote;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async failItem(
    itemId: string,
    errorCode: string,
    maxIntentos: number,
  ): Promise<LoteRecord | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query<LoteItemDbRow>(
        `SELECT ${ITEM_COLUMNS} FROM lote_items WHERE id = $1 FOR UPDATE`,
        [itemId],
      );
      const item = current.rows[0];
      if (!item) {
        await client.query('ROLLBACK');
        return null;
      }
      const reintenta = loteItemReintenta(errorCode) && item.intentos < maxIntentos;
      if (reintenta) {
        await client.query(
          `UPDATE lote_items
              SET estado = 'PENDIENTE', error_code = $2,
                  proximo_intento_en = now() + (least(60, power(2, $3::int)) || ' seconds')::interval,
                  actualizado_en = now()
            WHERE id = $1`,
          [itemId, errorCode, item.intentos],
        );
      } else {
        await client.query(
          `UPDATE lote_items
              SET estado = 'ERROR', error_code = $2, actualizado_en = now()
            WHERE id = $1`,
          [itemId, errorCode],
        );
      }
      const lote = await recalcular(client, item.lote_id);
      if (lote) await notificar(client, lote);
      await client.query('COMMIT');
      return lote;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async releaseExpiredLeases(leaseSegundos: number): Promise<number> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const liberados = await client.query<{ lote_id: string }>(
        `UPDATE lote_items
            SET estado = 'PENDIENTE', intentos = intentos + 1,
                proximo_intento_en = now(), actualizado_en = now()
          WHERE estado = 'PROCESANDO'
            AND actualizado_en < now() - ($1::int || ' seconds')::interval
          RETURNING lote_id`,
        [leaseSegundos],
      );
      const lotes = [...new Set(liberados.rows.map((row) => row.lote_id))];
      for (const loteId of lotes) {
        const lote = await recalcular(client, loteId);
        if (lote) await notificar(client, lote);
      }
      await client.query('COMMIT');
      return liberados.rowCount ?? 0;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async reintentar(
    loteId: string,
    reintentables: readonly string[],
  ): Promise<ReintentoLoteResult | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const loteRow = (
        await client.query<LoteDbRow>(
          `SELECT ${LOTE_COLUMNS} FROM lotes WHERE id = $1 FOR UPDATE`,
          [loteId],
        )
      ).rows[0];
      if (!loteRow) {
        await client.query('ROLLBACK');
        return null;
      }
      const devueltos = await client.query(
        `UPDATE lote_items
            SET estado = 'PENDIENTE', intentos = 0, error_code = NULL,
                proximo_intento_en = now(), actualizado_en = now()
          WHERE lote_id = $1 AND estado = 'ERROR' AND error_code = ANY($2::text[])
          RETURNING id`,
        [loteId, reintentables],
      );
      const reintentados = devueltos.rowCount ?? 0;
      if (reintentados > 0) {
        await client.query(
          `UPDATE lotes SET estado = 'PROCESANDO', actualizado_en = now() WHERE id = $1`,
          [loteId],
        );
      }
      let lote = await recalcular(client, loteId);
      if (lote && reintentados > 0 && lote.procesados < lote.total) {
        const actualizado = (
          await client.query<LoteDbRow>(
            `UPDATE lotes SET estado = 'PROCESANDO', actualizado_en = now()
              WHERE id = $1 RETURNING ${LOTE_COLUMNS}`,
            [loteId],
          )
        ).rows[0];
        if (actualizado) lote = mapLote(actualizado);
      }
      if (lote) await notificar(client, lote);
      await client.query('COMMIT');
      return lote ? { lote, reintentados } : null;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async cancelar(loteId: string): Promise<CancelarLoteResult | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const loteRow = (
        await client.query<LoteDbRow>(
          `SELECT ${LOTE_COLUMNS} FROM lotes WHERE id = $1 FOR UPDATE`,
          [loteId],
        )
      ).rows[0];
      if (!loteRow) {
        await client.query('ROLLBACK');
        return null;
      }
      const omitidos = await client.query(
        `UPDATE lote_items
            SET estado = 'OMITIDO', error_code = NULL, actualizado_en = now()
          WHERE lote_id = $1 AND estado IN ('PENDIENTE', 'PROCESANDO')
          RETURNING id`,
        [loteId],
      );
      let lote = await recalcular(client, loteId);
      const cancelado = (
        await client.query<LoteDbRow>(
          `UPDATE lotes SET estado = 'CANCELADO', actualizado_en = now()
            WHERE id = $1 RETURNING ${LOTE_COLUMNS}`,
          [loteId],
        )
      ).rows[0];
      lote = cancelado ? mapLote(cancelado) : lote;
      if (lote) await notificar(client, lote);
      await client.query('COMMIT');
      return lote ? { lote, omitidos: omitidos.rowCount ?? 0 } : null;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
