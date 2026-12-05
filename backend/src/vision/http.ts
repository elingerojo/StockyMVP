import { apiError } from '../errors';
import type { VisionAnalysis, VisionClient, VisionHealth } from './types';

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
 * proxy que corto la conexion. Un 403 (acceso publico), el 501 de "no
 * implementado" y un 500 son deterministas: reintentarlos solo retrasa el error.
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
        const body = (await response.json().catch(() => null)) as EmbedResponse | null;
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

      if (!esUltimo && REINTENTABLES.has(response.status)) {
        await esperar(RETRY_DELAY_MS);
        continue;
      }
      throw apiError('VISION_NO_DISPONIBLE', `vision respondio ${response.status}`);
    }

    // Inalcanzable: cada iteracion termina en `return` o en `throw`.
    throw apiError('VISION_NO_DISPONIBLE');
  }

  async health(): Promise<VisionHealth> {
    try {
      const response = await fetch(`${this.baseUrl}/ready`, {
        signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
      });
      // Cualquier respuesta prueba que el enlace privado funciona; 503 solo
      // significa que aun no hay pesos cargados.
      return { ok: response.ok, ready: response.ok, reachable: true, backend: 'http' };
    } catch {
      return { ok: false, ready: false, reachable: false, backend: 'http' };
    }
  }
}
