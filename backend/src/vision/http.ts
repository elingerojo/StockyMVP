import { apiError } from '../errors';
import type { VisionAnalysis, VisionClient, VisionHealth } from './types';

interface EmbedResponse {
  embedding: number[];
  color_lab: [number, number, number];
  calidad?: { laplaciano?: number; brillo?: number; aceptable?: boolean };
  recorte_key?: string | null;
}

/** Live client for the FastAPI vision service (dev/production). */
export class HttpVisionClient implements VisionClient {
  constructor(private readonly baseUrl: string) {}

  async analyze(input: { bytes: Buffer; mime: string }): Promise<VisionAnalysis> {
    const form = new FormData();
    // Copy into a plain buffer view so the Blob constructor stays portable.
    const copy = new Uint8Array(input.bytes.length);
    copy.set(input.bytes);
    form.append('photo', new Blob([copy], { type: input.mime }), 'photo');

    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/internal/embed`, { method: 'POST', body: form });
    } catch {
      throw apiError('VISION_NO_DISPONIBLE');
    }
    if (!response.ok) {
      throw apiError('VISION_NO_DISPONIBLE', `vision respondio ${response.status}`);
    }
    const body = (await response.json()) as EmbedResponse;
    const calidad = body.calidad ?? {};
    return {
      embedding: body.embedding,
      colorLab: body.color_lab,
      calidad: {
        laplaciano: calidad.laplaciano ?? 0,
        brillo: calidad.brillo ?? 0,
        aceptable: calidad.aceptable ?? true,
      },
      recorteKey: body.recorte_key ?? null,
    };
  }

  async health(): Promise<VisionHealth> {
    try {
      const response = await fetch(`${this.baseUrl}/ready`);
      return { ok: response.ok, ready: response.ok, backend: 'http' };
    } catch {
      return { ok: false, ready: false, backend: 'http' };
    }
  }
}
