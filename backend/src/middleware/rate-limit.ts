import type { Request, RequestHandler } from 'express';

/**
 * F9 — rate limit por IP.
 *
 * Una ventana fija en memoria es suficiente porque `api` corre en una sola
 * instancia (00 §5). No se cuentan las sondas de salud ni los preflight, y el
 * rechazo responde `429` con `Retry-After`, que es lo que exige la aceptación 2.
 */

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  now?: () => number;
  /** Las sondas de la plataforma no compiten con el tráfico de la app. */
  skip?: (req: Request) => boolean;
}

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSec: number;
  remaining: number;
  limit: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

function rutaSaltada(req: Request): boolean {
  if (req.method === 'OPTIONS') return true;
  const path = req.path;
  return path === '/health' || path.startsWith('/health/') || path.startsWith('/files/');
}

/**
 * La plataforma está delante del API, así que la IP real llega en cabeceras.
 * Se prefiere `cf-connecting-ip` (Cloudflare) y después el primer salto de
 * `x-forwarded-for`; `req.ip` queda como último recurso.
 */
export function clientIp(req: Request): string {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.trim() !== '') return cf.trim();
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim() !== '') {
    return forwarded.split(',')[0]?.trim() || 'desconocido';
  }
  if (Array.isArray(forwarded) && forwarded[0]) return forwarded[0].split(',')[0]?.trim() ?? 'desconocido';
  return req.ip ?? req.socket.remoteAddress ?? 'desconocido';
}

export function createRateLimiter(options: RateLimitOptions): {
  check(key: string): RateLimitDecision;
  middleware(): RequestHandler;
} {
  const now = options.now ?? (() => Date.now());
  const max = Math.max(1, Math.trunc(options.max));
  const windowMs = Math.max(1, Math.trunc(options.windowMs));
  const buckets = new Map<string, Bucket>();
  let ultimaLimpieza = now();

  function limpiar(actual: number): void {
    // Barrido amortizado: una entrada vencida no se guarda para siempre.
    if (actual - ultimaLimpieza < windowMs) return;
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= actual) buckets.delete(key);
    }
    ultimaLimpieza = actual;
  }

  function check(key: string): RateLimitDecision {
    const actual = now();
    limpiar(actual);
    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= actual) {
      buckets.set(key, { count: 1, resetAt: actual + windowMs });
      return { allowed: true, retryAfterSec: 0, remaining: max - 1, limit: max };
    }
    if (bucket.count >= max) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - actual) / 1000)),
        remaining: 0,
        limit: max,
      };
    }
    bucket.count += 1;
    return {
      allowed: true,
      retryAfterSec: 0,
      remaining: Math.max(0, max - bucket.count),
      limit: max,
    };
  }

  return {
    check,
    middleware() {
      const skip = options.skip ?? rutaSaltada;
      return (req, res, next) => {
        if (skip(req)) {
          next();
          return;
        }
        const decision = check(clientIp(req));
        res.setHeader('RateLimit-Limit', String(decision.limit));
        res.setHeader('RateLimit-Remaining', String(decision.remaining));
        if (!decision.allowed) {
          res.setHeader('Retry-After', String(decision.retryAfterSec));
          res.status(429).json({
            code: 'DEMASIADAS_PETICIONES',
            request_id: req.request_id,
            retry_after_seg: decision.retryAfterSec,
          });
          return;
        }
        next();
      };
    },
  };
}
