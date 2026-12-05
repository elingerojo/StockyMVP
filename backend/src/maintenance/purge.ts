import type { Pool, PoolClient } from 'pg';
import type { PurgaReportApi } from '@stocky/shared';
import type { AppConfig } from '../config';
import type { ObjectStorage } from '../storage/types';

/**
 * F7 — barrido de mantenimiento.
 *
 * Cinco operaciones, en este orden:
 *
 * 1. `activo` → `agotado` a los 60 días sin stock, con `purgar_desde` a 30 días.
 * 2. `agotado` → `purgado`: borra las referencias de nivel SKU y los objetos R2
 *    que quedan libres; conserva catálogo, movimientos, capturas y ediciones y
 *    nunca toca una referencia de nivel producto.
 * 3. Purga de lotes cerrados a `LOTE_RETENCION_DIAS`; capturas y movimientos
 *    sobreviven porque sus FK son `ON DELETE SET NULL`.
 * 4. Barrido diario de `tmp/`: sella la captura (una sola sentencia con
 *    `foto_id = NULL` y `medios_retirados_en`), borra la fila de `fotos` y solo
 *    entonces el objeto. Un fallo conserva fila y objeto.
 * 5. Revisión de huérfanos de `tmp/` (trimestral, opt-in): lista por prefijo y
 *    borra lo que no tenga fila. `catalogo/` nunca se lista.
 *
 * El modo informe recorre las mismas reglas y no escribe nada.
 */

const DIAS_AGOTADO = 60;
const DIAS_PURGA_ESPERA = 30;

export interface PurgaOptions {
  apply: boolean;
  incluirHuerfanos?: boolean;
  limiteTmp?: number;
}

interface FotoClaves {
  bucket_key: string;
  miniatura_key: string | null;
  recorte_key: string | null;
}

function emptyReport(apply: boolean): PurgaReportApi {
  return {
    modo: apply ? 'aplicar' : 'informe',
    sin_base: false,
    ciclo: { agotados: 0, purgados: 0, referencias_borradas: 0, objetos_borrados: 0 },
    lotes_borrados: 0,
    tmp: {
      candidatas: 0,
      capturas_selladas: 0,
      filas_borradas: 0,
      objetos_borrados: 0,
      conservadas: 0,
    },
    huerfanos: { revisados: false, encontrados: 0, borrados: 0 },
    errores: [],
  };
}

async function withTransaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

function clavesDe(foto: FotoClaves): string[] {
  return [foto.bucket_key, foto.miniatura_key, foto.recorte_key].filter(
    (key): key is string => typeof key === 'string' && key.length > 0,
  );
}

async function borrarObjetos(
  storage: ObjectStorage,
  keys: readonly string[],
  errores: string[],
): Promise<number> {
  let borrados = 0;
  for (const key of keys) {
    try {
      await storage.delete(key);
      borrados += 1;
    } catch (error) {
      errores.push(
        `objeto ${key}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return borrados;
}

async function fotoEnUso(pool: Pool, fotoId: string): Promise<boolean> {
  const result = await pool.query<{ en_uso: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM referencias_visuales WHERE foto_id = $1)
         OR EXISTS (SELECT 1 FROM ubicacion_fotos WHERE foto_id = $1) AS en_uso`,
    [fotoId],
  );
  return result.rows[0]?.en_uso === true;
}

// ---------------------------------------------------------------------------
// 1 y 2 — ciclo de vida del SKU
// ---------------------------------------------------------------------------

async function cicloDeVida(
  pool: Pool,
  storage: ObjectStorage,
  apply: boolean,
  report: PurgaReportApi,
): Promise<void> {
  const dia = `${DIAS_AGOTADO} days`;
  if (!apply) {
    const agotables = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n
         FROM skus s
        WHERE s.estado_catalogo = 'ACTIVO'
          AND s.estado_ciclo_vida = 'activo'
          AND s.fecha_ingreso < now() - ($1)::interval
          AND COALESCE((SELECT SUM(m.cantidad * m.signo)
                          FROM movimientos m WHERE m.sku_id = s.id), 0) <= 0`,
      [dia],
    );
    const purgables = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n
         FROM skus
        WHERE estado_ciclo_vida = 'agotado'
          AND purgar_desde IS NOT NULL
          AND purgar_desde <= now()`,
    );
    report.ciclo.agotados = Number(agotables.rows[0]?.n ?? 0);
    report.ciclo.purgados = Number(purgables.rows[0]?.n ?? 0);
    return;
  }

  const agotados = await pool.query<{ id: string }>(
    `UPDATE skus s
        SET estado_ciclo_vida = 'agotado',
            fecha_agotado = now(),
            purgar_desde = now() + ($2)::interval,
            actualizado_en = now()
      WHERE s.estado_catalogo = 'ACTIVO'
        AND s.estado_ciclo_vida = 'activo'
        AND s.fecha_ingreso < now() - ($1)::interval
        AND COALESCE((SELECT SUM(m.cantidad * m.signo)
                        FROM movimientos m WHERE m.sku_id = s.id), 0) <= 0
      RETURNING s.id`,
    [dia, `${DIAS_PURGA_ESPERA} days`],
  );
  report.ciclo.agotados = agotados.rowCount ?? 0;

  const candidates = await pool.query<{ id: string }>(
    `SELECT id FROM skus
      WHERE estado_ciclo_vida = 'agotado'
        AND purgar_desde IS NOT NULL
        AND purgar_desde <= now()`,
  );

  for (const row of candidates.rows) {
    try {
      const { fotos, referencias } = await withTransaction(pool, async (client) => {
        const refs = await client.query<{ foto_id: string }>(
          `SELECT DISTINCT foto_id FROM referencias_visuales WHERE sku_id = $1`,
          [row.id],
        );
        const deleted = await client.query(
          `DELETE FROM referencias_visuales WHERE sku_id = $1`,
          [row.id],
        );
        await client.query(
          `UPDATE skus
              SET estado_ciclo_vida = 'purgado',
                  purgar_desde = NULL,
                  actualizado_en = now()
            WHERE id = $1`,
          [row.id],
        );
        return {
          fotos: refs.rows.map((ref) => ref.foto_id),
          referencias: deleted.rowCount ?? 0,
        };
      });
      report.ciclo.purgados += 1;
      report.ciclo.referencias_borradas += referencias;

      // La evidencia compartida no se borra: solo el objeto que quedó libre.
      for (const fotoId of fotos) {
        if (await fotoEnUso(pool, fotoId)) continue;
        const foto = await pool.query<FotoClaves>(
          `SELECT bucket_key, miniatura_key, recorte_key FROM fotos WHERE id = $1`,
          [fotoId],
        );
        const claves = foto.rows[0] ? clavesDe(foto.rows[0]) : [];
        report.ciclo.objetos_borrados += await borrarObjetos(storage, claves, report.errores);
      }
    } catch (error) {
      report.errores.push(
        `sku ${row.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 3 — lotes cerrados
// ---------------------------------------------------------------------------

async function purgarLotes(
  pool: Pool,
  config: AppConfig,
  apply: boolean,
  report: PurgaReportApi,
): Promise<void> {
  const dias = `${config.loteRetencionDias} days`;
  if (!apply) {
    const result = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM lotes
        WHERE estado IN ('COMPLETADO', 'PARCIAL', 'FALLIDO', 'CANCELADO')
          AND actualizado_en < now() - ($1)::interval`,
      [dias],
    );
    report.lotes_borrados = Number(result.rows[0]?.n ?? 0);
    return;
  }
  const deleted = await pool.query(
    `DELETE FROM lotes
      WHERE estado IN ('COMPLETADO', 'PARCIAL', 'FALLIDO', 'CANCELADO')
        AND actualizado_en < now() - ($1)::interval`,
    [dias],
  );
  report.lotes_borrados = deleted.rowCount ?? 0;
}

// ---------------------------------------------------------------------------
// 4 — barrido diario de tmp/
// ---------------------------------------------------------------------------

interface FotoCandidata extends FotoClaves {
  id: string;
}

async function candidatasTmp(
  pool: Pool,
  config: AppConfig,
  limite: number,
): Promise<FotoCandidata[]> {
  const result = await pool.query<FotoCandidata>(
    `SELECT f.id, f.bucket_key, f.miniatura_key, f.recorte_key
       FROM fotos f
      WHERE NOT f.permanente
        AND f.creado_en < now() - ($1)::interval
        AND NOT EXISTS (SELECT 1 FROM referencias_visuales r WHERE r.foto_id = f.id)
        AND NOT EXISTS (SELECT 1 FROM ubicacion_fotos u WHERE u.foto_id = f.id)
      ORDER BY f.creado_en ASC
      LIMIT $2`,
    [`${config.capturaRetencionDias} days`, limite],
  );
  return result.rows;
}

async function barrerTmp(
  pool: Pool,
  storage: ObjectStorage,
  config: AppConfig,
  apply: boolean,
  limite: number,
  report: PurgaReportApi,
): Promise<void> {
  const candidatas = await candidatasTmp(pool, config, limite);
  report.tmp.candidatas = candidatas.length;

  if (!apply) {
    if (candidatas.length > 0) {
      const selladas = await pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM capturas
          WHERE foto_id = ANY($1::uuid[]) AND medios_retirados_en IS NULL`,
        [candidatas.map((foto) => foto.id)],
      );
      report.tmp.capturas_selladas = Number(selladas.rows[0]?.n ?? 0);
    }
    return;
  }

  for (const foto of candidatas) {
    try {
      // El sellado y el borrado de la fila son atómicos; si el `RESTRICT` de
      // una referencia inesperada falla, la transacción conserva ambos.
      const sellado = await withTransaction(pool, async (client) => {
        const capturas = await client.query(
          `UPDATE capturas
              SET foto_id = NULL,
                  medios_retirados_en = now()
            WHERE foto_id = $1 AND medios_retirados_en IS NULL`,
          [foto.id],
        );
        const filas = await client.query(`DELETE FROM fotos WHERE id = $1`, [foto.id]);
        return { capturas: capturas.rowCount ?? 0, filas: filas.rowCount ?? 0 };
      });
      if (sellado.filas === 0) {
        report.tmp.conservadas += 1;
        continue;
      }
      report.tmp.capturas_selladas += sellado.capturas;
      report.tmp.filas_borradas += 1;
      report.tmp.objetos_borrados += await borrarObjetos(
        storage,
        clavesDe(foto),
        report.errores,
      );
    } catch (error) {
      report.tmp.conservadas += 1;
      report.errores.push(
        `foto ${foto.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 5 — huérfanos de tmp/ (trimestral)
// ---------------------------------------------------------------------------

export interface HuerfanosResult {
  revisados: boolean;
  encontrados: number;
  borrados: number;
  errores: string[];
}

/**
 * Revisión trimestral de `tmp/`. Se exporta aparte para que el smoke de `dev`
 * pueda ejercer el borrado real sobre un prefijo aislado sin arrastrar el resto
 * del barrido.
 */
export async function revisarHuerfanosTmp(
  pool: Pool,
  storage: ObjectStorage,
  config: AppConfig,
  apply: boolean,
): Promise<HuerfanosResult> {
  const prefix = `${config.r2Prefix}tmp/`;
  const keys = await storage.list(prefix);
  const filas = await pool.query<FotoClaves>(
    `SELECT bucket_key, miniatura_key, recorte_key
       FROM fotos
      WHERE bucket_key LIKE $1 OR miniatura_key LIKE $1 OR recorte_key LIKE $1`,
    [`${prefix}%`],
  );
  const conocidas = new Set<string>();
  for (const fila of filas.rows) {
    for (const key of clavesDe(fila)) conocidas.add(key);
  }
  const huerfanos = keys.filter((key) => !conocidas.has(key));
  const result: HuerfanosResult = {
    revisados: true,
    encontrados: huerfanos.length,
    borrados: 0,
    errores: [],
  };
  if (!apply) return result;
  for (const key of huerfanos) {
    try {
      await storage.delete(key);
      result.borrados += 1;
    } catch (error) {
      result.errores.push(
        `huerfano ${key}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return result;
}

/**
 * Ejecuta el barrido. `pool === null` significa ambiente delgado: no hay base
 * ni objetos que barrer, y el reporte lo declara con `sin_base`.
 */
export async function runPurge(
  pool: Pool | null,
  storage: ObjectStorage,
  config: AppConfig,
  options: PurgaOptions,
): Promise<PurgaReportApi> {
  const report = emptyReport(options.apply);
  if (!pool) {
    report.sin_base = true;
    return report;
  }

  const limiteTmp = options.limiteTmp ?? 200;

  await cicloDeVida(pool, storage, options.apply, report);
  await purgarLotes(pool, config, options.apply, report);
  await barrerTmp(pool, storage, config, options.apply, limiteTmp, report);
  if (options.incluirHuerfanos) {
    const huerfanos = await revisarHuerfanosTmp(pool, storage, config, options.apply);
    report.huerfanos = {
      revisados: huerfanos.revisados,
      encontrados: huerfanos.encontrados,
      borrados: huerfanos.borrados,
    };
    report.errores.push(...huerfanos.errores);
  }

  return report;
}
