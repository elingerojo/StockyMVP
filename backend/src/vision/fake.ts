import { createHash } from 'node:crypto';
import { l2Normalize } from '@stocky/shared';
import { apiError } from '../errors';
import type { VisionAnalysis, VisionClient, VisionHealth } from './types';

export const FAKE_EMBED_DIM = 768;

/**
 * Deterministic 768-d embedding derived from the photo bytes. The same photo
 * yields the same vector, so local tests can seed references that match a
 * capture without any network or model weights.
 */
export function fakeEmbeddingForBytes(bytes: Buffer): number[] {
  const base = createHash('sha256').update(bytes).digest();
  const values: number[] = [];
  let counter = 0;
  while (values.length < FAKE_EMBED_DIM) {
    const digest = createHash('sha256')
      .update(base)
      .update(Buffer.from([counter & 0xff]))
      .digest();
    for (let i = 0; i < digest.length && values.length < FAKE_EMBED_DIM; i += 1) {
      const byte = digest[i] ?? 0;
      values.push((byte / 255) * 2 - 1);
    }
    counter += 1;
  }
  return l2Normalize(values);
}

export function fakeColorLabForBytes(bytes: Buffer): [number, number, number] {
  const digest = createHash('sha256').update(bytes).update('color').digest();
  const L = 20 + ((digest[0] ?? 0) / 255) * 80;
  const a = ((digest[1] ?? 0) / 255) * 160 - 80;
  const b = ((digest[2] ?? 0) / 255) * 160 - 80;
  return [L, a, b];
}

export class FakeVisionClient implements VisionClient {
  async analyze(input: { bytes: Buffer; mime: string }): Promise<VisionAnalysis> {
    if (input.bytes.length === 0) {
      throw apiError('IMAGEN_INVALIDA', 'foto vacia');
    }
    return {
      embedding: fakeEmbeddingForBytes(input.bytes),
      colorLab: fakeColorLabForBytes(input.bytes),
      calidad: { laplaciano: 100, brillo: 0.5, aceptable: true },
      recorteKey: null,
    };
  }

  async health(): Promise<VisionHealth> {
    return {
      ok: true,
      ready: true,
      reachable: true,
      backend: 'fake',
      segmentacion: 'fake',
      embedding: 'fake',
      modelPair: null,
    };
  }
}
