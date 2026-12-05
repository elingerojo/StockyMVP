import type { Pool } from 'pg';
import type { AppConfig } from '../config';
import { apiError } from '../errors';
import type { ModelPair, VisionClient } from './types';

/**
 * F3: el par de modelos es un invariante de despliegue (I12).
 *
 * `vision` publica en `/ready` el par que produce; `api` guarda en
 * `modelos_vision` la fila activa con la que se escribieron las referencias.
 * Si los dos no coinciden, una captura no puede compararse contra el espacio
 * vectorial correcto, asi que se responde 503 antes de gastar inferencia.
 *
 * La comprobacion se cachea: no se consulta la base en cada captura. Un fallo
 * no se cachea, para que el servicio se recupere apenas el par vuelva a cuadrar.
 */

export const PAIR_FIELDS = [
  'nombre',
  'seg_model_id',
  'seg_input_size',
  'seg_quant',
  'embed_model_id',
  'embed_dim',
  'embed_pooling',
] as const;

export type PairField = (typeof PAIR_FIELDS)[number];

export interface ActivePairRow {
  nombre: string;
  seg_model_id: string;
  seg_input_size: number;
  seg_quant: string;
  embed_model_id: string;
  embed_dim: number;
  embed_pooling: string;
}

export function pairMismatch(row: ActivePairRow, pair: ModelPair): PairField | null {
  for (const field of PAIR_FIELDS) {
    if (field === 'seg_input_size' || field === 'embed_dim') {
      if (Number(row[field]) !== Number(pair[field])) return field;
      continue;
    }
    if (String(row[field]) !== String(pair[field])) return field;
  }
  return null;
}

export const ACTIVE_PAIR_SQL = `
  SELECT nombre, seg_model_id, seg_input_size, seg_quant,
         embed_model_id, embed_dim, embed_pooling
    FROM modelos_vision
   WHERE activo
   LIMIT 1`;

export interface PairGuardDeps {
  config: Pick<AppConfig, 'visionMode'>;
  db: Pick<Pool, 'query'> | null;
  vision: VisionClient;
}

export class ModelPairGuard {
  private lastOkAt = 0;

  constructor(
    private readonly deps: PairGuardDeps,
    private readonly ttlMs: number = 30_000,
  ) {}

  /** Fuerza la proxima comprobacion (util al cambiar la fila activa). */
  invalidate(): void {
    this.lastOkAt = 0;
  }

  async ensure(): Promise<void> {
    // En modo fake no hay par real que comparar.
    if (this.deps.config.visionMode !== 'live') return;
    const now = Date.now();
    if (this.lastOkAt > 0 && now - this.lastOkAt < this.ttlMs) return;

    const health = await this.deps.vision.health();
    if (!health.reachable) {
      throw apiError('VISION_NO_DISPONIBLE', 'vision no alcanzable');
    }
    if (!health.ready) {
      throw apiError('VISION_NO_DISPONIBLE', 'vision no lista');
    }
    // Un servicio sin par publicado no puede compararse; no se inventa el veto.
    if (!health.modelPair) return;
    if (!this.deps.db) return;

    const result = await this.deps.db.query<ActivePairRow>(ACTIVE_PAIR_SQL);
    const row = result.rows[0];
    if (!row) {
      throw apiError('VISION_NO_DISPONIBLE', 'sin modelos_vision activo');
    }
    const field = pairMismatch(row, health.modelPair);
    if (field) {
      throw apiError('VISION_NO_DISPONIBLE', `par de modelos desalineado (${field})`);
    }
    this.lastOkAt = Date.now();
  }
}
