import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { isApiError } from '../errors';
import {
  ModelPairGuard,
  PAIR_FIELDS,
  pairMismatch,
  type ActivePairRow,
} from '../vision/pair';
import type { VisionClient, VisionHealth } from '../vision/types';

/**
 * F3: el par de modelos es el invariante I12. `api` compara lo que declara
 * `vision` con la fila activa de `modelos_vision` antes de inferir.
 */

const ROW: ActivePairRow = {
  nombre: 'dino_v3_vitb16_ben2',
  seg_model_id: 'PramaLLC/BEN2',
  seg_input_size: 1024,
  seg_quant: 'fp32',
  embed_model_id: 'onnx-community/dinov3',
  embed_dim: 768,
  embed_pooling: 'cls',
};

const HEALTH: VisionHealth = {
  ok: true,
  ready: true,
  reachable: true,
  modelPair: { ...ROW },
};

function visionWith(health: VisionHealth): VisionClient & { calls: () => number } {
  let calls = 0;
  return {
    analyze: async () => {
      throw new Error('no se usa');
    },
    health: async () => {
      calls += 1;
      return health;
    },
    calls: () => calls,
  };
}

function dbWith(row: ActivePairRow | null): Pick<Pool, 'query'> {
  const query = vi.fn(async () => ({ rows: row ? [row] : [] }));
  return { query } as unknown as Pick<Pool, 'query'>;
}

describe('pairMismatch', () => {
  it('acepta un par identico', () => {
    expect(pairMismatch(ROW, { ...ROW })).toBeNull();
  });

  it.each(PAIR_FIELDS)('detecta una diferencia en %s', (field) => {
    const pair = { ...ROW } as Record<string, string | number>;
    pair[field] = field === 'seg_input_size' || field === 'embed_dim' ? 1 : 'otro';
    expect(pairMismatch(ROW, pair as unknown as ActivePairRow)).toBe(field);
  });
});

describe('ModelPairGuard', () => {
  it('no consulta nada en modo fake', async () => {
    const vision = visionWith(HEALTH);
    const guard = new ModelPairGuard({ config: { visionMode: 'fake' }, db: dbWith(ROW), vision });

    await guard.ensure();

    expect(vision.calls()).toBe(0);
  });

  it('resuelve cuando el par coincide y cachea el exito', async () => {
    const vision = visionWith(HEALTH);
    const db = dbWith(ROW);
    const guard = new ModelPairGuard({ config: { visionMode: 'live' }, db, vision });

    await guard.ensure();
    await guard.ensure();

    expect(vision.calls()).toBe(1);
  });

  it('rechaza con 503 cuando el par esta desalineado', async () => {
    const vision = visionWith(HEALTH);
    const db = dbWith({ ...ROW, embed_dim: 512 });
    const guard = new ModelPairGuard({ config: { visionMode: 'live' }, db, vision });

    const error = await guard.ensure().catch((value: unknown) => value);

    expect(isApiError(error)).toBe(true);
    if (isApiError(error)) {
      expect(error.code).toBe('VISION_NO_DISPONIBLE');
      expect(error.status).toBe(503);
      expect(error.message).toContain('desalineado');
    }
  });

  it('no cachea un fallo: reintenta en la siguiente captura', async () => {
    const vision = visionWith(HEALTH);
    const db = dbWith({ ...ROW, embed_dim: 512 });
    const guard = new ModelPairGuard({ config: { visionMode: 'live' }, db, vision });

    await guard.ensure().catch(() => undefined);
    await guard.ensure().catch(() => undefined);

    expect(vision.calls()).toBe(2);
  });

  it('sin fila activa en la base rechaza la captura', async () => {
    const vision = visionWith(HEALTH);
    const guard = new ModelPairGuard({
      config: { visionMode: 'live' },
      db: dbWith(null),
      vision,
    });

    const error = await guard.ensure().catch((value: unknown) => value);

    expect(isApiError(error) && error.code === 'VISION_NO_DISPONIBLE').toBe(true);
  });

  it('un servicio sin par publicado no se compara y no bloquea', async () => {
    const vision = visionWith({ ...HEALTH, modelPair: null });
    const guard = new ModelPairGuard({
      config: { visionMode: 'live' },
      db: dbWith(ROW),
      vision,
    });

    await expect(guard.ensure()).resolves.toBeUndefined();
  });

  it('un servicio no alcanzable rechaza con 503', async () => {
    const vision = visionWith({ ok: false, ready: false, reachable: false, modelPair: null });
    const guard = new ModelPairGuard({
      config: { visionMode: 'live' },
      db: dbWith(ROW),
      vision,
    });

    const error = await guard.ensure().catch((value: unknown) => value);

    expect(isApiError(error) && error.code === 'VISION_NO_DISPONIBLE').toBe(true);
  });
});
