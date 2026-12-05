import type { RequestHandler } from 'express';
import type { AppConfig } from '../config';
import { apiError } from '../errors';
import { sesionElevada, sesionVigente } from './types';
import type { SessionStore } from './types';

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

export function requestIdMiddleware(): RequestHandler {
  return (req, res, next) => {
    const id = req.header('x-request-id') ?? crypto.randomUUID();
    req.request_id = id;
    res.setHeader('x-request-id', id);
    // The API is never cached (03 §5.1).
    res.setHeader('Cache-Control', 'no-store');
    next();
  };
}

/** Exact-origin allowlist with credentials, for the local split-port setup only. */
export function corsMiddleware(origins: string[]): RequestHandler {
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      if (origins.length > 0 && !origins.includes(origin)) {
        res.status(403).json({ code: 'ORIGEN_NO_PERMITIDO', request_id: req.request_id });
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader(
        'Access-Control-Allow-Methods',
        'GET,POST,PATCH,PUT,DELETE,OPTIONS',
      );
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,x-request-id');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  };
}

export function sessionMiddleware(store: SessionStore, config: AppConfig): RequestHandler {
  return (req, _res, next) => {
    const token = parseCookies(req.headers.cookie)[config.cookieName];
    if (!token) {
      next();
      return;
    }
    store
      .findSesionByToken(token)
      .then((sesion) => {
        if (sesion && sesionVigente(sesion)) {
          req.sesion = sesion;
          void store.touchSesion(sesion.id).catch(() => undefined);
        }
        next();
      })
      .catch((error: unknown) => next(error));
  };
}

export const requireSession: RequestHandler = (req, res, next) => {
  if (!req.sesion) {
    const error = apiError('NO_AUTENTICADO');
    res.status(error.status).json({ code: error.code, request_id: req.request_id });
    return;
  }
  next();
};

export const requireElevation: RequestHandler = (req, res, next) => {
  if (!sesionElevada(req.sesion)) {
    const error = apiError('ELEVACION_REQUERIDA');
    res.status(error.status).json({ code: error.code, request_id: req.request_id });
    return;
  }
  next();
};
