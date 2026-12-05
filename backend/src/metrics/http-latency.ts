import type { RequestHandler } from 'express';
import type { LatenciaRuta } from '@stocky/shared';

/**
 * F7 — latencia por ruta HTTP.
 *
 * El plan fija `api` en una sola instancia, así que una ventana en memoria es
 * suficiente y no añade una tabla ni un servicio. La clave normaliza los
 * parámetros (`/api/v1/skus/:id`) para que las rutas no se fragmenten por id.
 * `GET /metrics/latencies` expone el snapshot; los números nunca incluyen
 * vectores ni binarios.
 */
const MAX_MUESTRAS_POR_RUTA = 500;

function percentile(sorted: readonly number[], ratio: number): number | null {
  if (sorted.length === 0) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(ratio * sorted.length) - 1));
  return sorted[index] ?? null;
}

export class HttpLatencyRegistry {
  private readonly muestras = new Map<string, number[]>();

  record(ruta: string, ms: number): void {
    const valor = Number.isFinite(ms) ? Math.max(0, ms) : 0;
    const lista = this.muestras.get(ruta) ?? [];
    lista.push(valor);
    if (lista.length > MAX_MUESTRAS_POR_RUTA) lista.shift();
    this.muestras.set(ruta, lista);
  }

  snapshot(): LatenciaRuta[] {
    return [...this.muestras.entries()]
      .map(([clave, valores]) => {
        const ordenados = [...valores].sort((a, b) => a - b);
        return {
          clave,
          n: ordenados.length,
          p50: percentile(ordenados, 0.5),
          p95: percentile(ordenados, 0.95),
        };
      })
      .sort((a, b) => a.clave.localeCompare(b.clave));
  }

  reset(): void {
    this.muestras.clear();
  }
}

/** Registro compartido por el proceso `api`. */
export const httpLatency = new HttpLatencyRegistry();

function rutaDe(req: { method: string; baseUrl?: string; route?: { path?: string }; path: string }): string {
  const base = req.baseUrl ?? '';
  const routePath = req.route?.path;
  return `${req.method} ${base}${routePath ?? req.path}`;
}

export function httpLatencyMiddleware(registry: HttpLatencyRegistry = httpLatency): RequestHandler {
  return (req, res, next) => {
    const startedAt = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - startedAt) / 1e6;
      registry.record(rutaDe(req), ms);
    });
    next();
  };
}
