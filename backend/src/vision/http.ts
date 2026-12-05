import { apiError } from '../errors';
import type { ModelPair, VisionAnalysis, VisionClient, VisionHealth } from './types';

/**
 * Un contenedor dormido (serverless) tarda en despertar, asi que la sonda de
 * salud espera mas que una peticion normal antes de darse por vencida.
 */
const HEALTH_TIMEOUT_MS = 15_000;

/**
 * Timeout por intento de analisis. El valor real llega desde `VISION_TIMEOUT_MS`
 * (ver la matriz de `03-operacion.md` §5); este es solo el respaldo.
 */
const DEFAULT_ANALYZE_TIMEOUT_MS = 30_000;

/**
 * Intentos totales. El segundo existe por el arranque en frio: `vision` duerme
 * y el primer llamado despues del reposo paga el despertar, que puede cortar la
 * conexion aunque el servicio si arranque.
 */
const ANALYZE_ATTEMPTS = 2;

/** Pausa entre intentos: no compite con el arranque, solo evita martillar. */
const RETRY_DELAY_MS = 500;

/**
 * Solo estos codigos pueden venir de un contenedor que todavia arranca o de un
 * proxy que corto la conexion. Un 403 (acceso publico) y un 500 son
 * deterministas: reintentarlos solo retrasa el error. El 422 de imagen
 * invalida tampoco se reintenta: la foto no cambia entre intentos.
 */
const REINTENTABLES = new Set([502, 503, 504]);

function esperar(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface EmbedResponse {
  embedding: number[];
  color_lab: [number, number, number];
  calidad?: { laplaciano?: number; brillo?: number; aceptable?: boolean };
  recorte_key?: string | null;
}

interface ErrorBody {
  error?: string;
  message?: string;
}

interface ReadyBody {
  status?: string;
  segmentacion?: string;
  embedding?: string;
  model_pair?: Partial<ModelPair> | null;
}

function mapPair(raw: Partial<ModelPair> | null | undefined): ModelPair | null {
  if (!raw) return null;
  if (
    typeof raw.nombre !== 'string' ||
    typeof raw.seg_model_id !== 'string' ||
    typeof raw.embed_model_id !== 'string' ||
    typeof raw.seg_quant !== 'string' ||
    typeof raw.embed_pooling !== 'string' ||
    typeof raw.seg_input_size !== 'number' ||
    typeof raw.embed_dim !== 'number'
  ) {
    return null;
  }
  return {
    nombre: raw.nombre,
    seg_model_id: raw.seg_model_id,
    seg_input_size: raw.seg_input_size,
    seg_quant: raw.seg_quant,
    embed_model_id: raw.embed_model_id,
    embed_dim: raw.embed_dim,
    embed_pooling: raw.embed_pooling,
  };
}

async function readJson<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

/** Live client for the FastAPI vision service (dev/production). */
export class HttpVisionClient implements VisionClient {
  constructor(
    private readonly baseUrl: string,
    private readonly analyzeTimeoutMs: number = DEFAULT_ANALYZE_TIMEOUT_MS,
  ) {}

  async analyze(input: { bytes: Buffer; mime: string }): Promise<VisionAnalysis> {
    const form = new FormData();
    // Copy into a plain buffer view so the Blob constructor stays portable.
    const copy = new Uint8Array(input.bytes.length);
    copy.set(input.bytes);
    form.append('photo', new Blob([copy], { type: input.mime }), 'photo');

    for (let attempt = 1; attempt <= ANALYZE_ATTEMPTS; attempt += 1) {
      const esUltimo = attempt === ANALYZE_ATTEMPTS;

      let response: Response;
      try {
        response = await fetch(`${this.baseUrl}/internal/embed`, {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(this.analyzeTimeoutMs),
        });
      } catch (error) {
        // Timeout o conexion cortada mientras el contenedor despierta.
        const motivo = error instanceof Error ? error.name : 'error';
        if (esUltimo) {
          throw apiError('VISION_NO_DISPONIBLE', `vision no respondio (${motivo})`);
        }
        await esperar(RETRY_DELAY_MS);
        continue;
      }

      if (response.ok) {
        const body = await readJson<EmbedResponse>(response);
        if (!body) {
          throw apiError('VISION_NO_DISPONIBLE', 'vision respondio sin cuerpo');
        }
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

      const error = await readJson<ErrorBody>(response);
      // Un rechazo de calidad es del cliente, no de la infraestructura: viaja
      // como IMAGEN_INVALIDA y no se reintenta (F3, aceptacion 3).
      if (response.status === 422 && error?.error === 'IMAGE_INVALID') {
        throw apiError('IMAGEN_INVALIDA', 'calidad o formato de imagen insuficiente');
      }

      if (!esUltimo && REINTENTABLES.has(response.status)) {
        await esperar(RETRY_DELAY_MS);
        continue;
      }
      throw apiError(
        'VISION_NO_DISPONIBLE',
        `vision respondio ${response.status}${error?.error ? `: ${error.error}` : ''}`,
      );
    }

    // Inalcanzable: cada iteracion termina en `return` o en `throw`.
    throw apiError('VISION_NO_DISPONIBLE');
  }

  async health(): Promise<VisionHealth> {
    try {
      const response = await fetch(`${this.baseUrl}/ready`, {
        signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
      });
      const body = await readJson<ReadyBody>(response);
      const modelPair = mapPair(body?.model_pair);
      // Cualquier respuesta prueba que el enlace privado funciona; 503 solo
      // significa que aun no hay pendientes de cargar los modelos.
      return {
        ok: response.ok,
        ready: response.ok && body?.status === 'ready',
        reachable: true,
        backend: 'http',
        segmentacion: body?.segmentacion,
        embedding: body?.embedding,
        modelPair,
      };
    } catch {
      return { ok: false, ready: false, reachable: false, backend: 'http', modelPair: null };
    }
  }
}
