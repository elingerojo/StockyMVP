import type { RequestHandler } from 'express';
import type { AppConfig } from '../config';
import { sesionElevada } from './types';

/**
 * Allowlist de la superficie de API (F1).
 *
 * La matriz de `00-referencia.md` §3 se declara aquí grupo por grupo: cada ruta
 * dice a qué columna pertenece (pública, sesión de dispositivo o sesión
 * elevada). El middleware recorre esta lista y falla cerrado: una ruta bajo
 * `/api/v1` que no esté declarada responde 404 y no llega a ningún router.
 *
 * Se declara la superficie completa, incluidas las rutas que llegan en fases
 * posteriores; mientras su router no exista, el 404 del middleware es la misma
 * respuesta que daría el fallback de la app.
 */
export type SurfaceAccess = 'public' | 'session' | 'elevated';

export interface SurfaceRule {
  /** Grupo de la matriz de §3, solo para diagnóstico y pruebas. */
  group: string;
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** Ruta exacta con `:param` para un segmento. */
  pattern: string;
  access: SurfaceAccess;
}

/**
 * Orden: primero las rutas más específicas del mismo método (por ejemplo
 * `POST /productos/:id/merge` antes de `POST /productos`). El emparejamiento es
 * exacto por segmentos, así que un patrón genérico no captura rutas hijas.
 */
export const SURFACE_RULES: readonly SurfaceRule[] = [
  // Salud: pública, solo estado y código (nunca datos).
  { group: 'salud', method: 'GET', pattern: '/health', access: 'public' },
  { group: 'salud', method: 'GET', pattern: '/health/db', access: 'public' },
  { group: 'salud', method: 'GET', pattern: '/health/vision', access: 'public' },
  { group: 'salud', method: 'GET', pattern: '/health/model-pair', access: 'public' },

  // Sesión: la invitación es la credencial; el resto exige cookie.
  { group: 'sesion', method: 'POST', pattern: '/api/v1/auth/enrolar', access: 'public' },
  { group: 'sesion', method: 'POST', pattern: '/api/v1/auth/elevar', access: 'session' },
  { group: 'sesion', method: 'POST', pattern: '/api/v1/auth/salir', access: 'session' },
  { group: 'sesion', method: 'GET', pattern: '/api/v1/auth/sesion', access: 'session' },
  { group: 'sesion', method: 'POST', pattern: '/api/v1/auth/invitaciones', access: 'elevated' },
  { group: 'sesion', method: 'GET', pattern: '/api/v1/auth/dispositivos', access: 'elevated' },
  {
    group: 'sesion',
    method: 'DELETE',
    pattern: '/api/v1/auth/dispositivos/:id',
    access: 'elevated',
  },

  // Capturas: la lectura global es de administración.
  { group: 'capturas', method: 'POST', pattern: '/api/v1/capturas', access: 'session' },
  {
    group: 'capturas',
    method: 'POST',
    pattern: '/api/v1/capturas/:id/drilldown',
    access: 'session',
  },
  {
    group: 'capturas',
    method: 'POST',
    pattern: '/api/v1/capturas/:id/feedback',
    access: 'session',
  },
  { group: 'capturas', method: 'GET', pattern: '/api/v1/capturas', access: 'elevated' },

  // Fotos: `GET /files/:token` solo existe con R2_MODE=fake (se filtra abajo).
  { group: 'fotos', method: 'POST', pattern: '/api/v1/fotos', access: 'session' },
  { group: 'fotos', method: 'GET', pattern: '/files/:token', access: 'session' },

  // Catálogo modelo.
  {
    group: 'catalogo-modelo',
    method: 'POST',
    pattern: '/api/v1/productos/:id/skus',
    access: 'session',
  },
  {
    group: 'catalogo-modelo',
    method: 'POST',
    pattern: '/api/v1/productos/:id/merge',
    access: 'elevated',
  },
  {
    group: 'catalogo-modelo',
    method: 'POST',
    pattern: '/api/v1/productos/:id/archivar',
    access: 'elevated',
  },
  {
    group: 'catalogo-modelo',
    method: 'POST',
    pattern: '/api/v1/productos/:id/reactivar',
    access: 'elevated',
  },
  { group: 'catalogo-modelo', method: 'GET', pattern: '/api/v1/productos/:id', access: 'session' },
  // Puerta de borradores: mismo contrato que el alta, sin promover nunca.
  {
    group: 'catalogo-modelo',
    method: 'POST',
    pattern: '/api/v1/productos/borrador',
    access: 'session',
  },
  { group: 'catalogo-modelo', method: 'POST', pattern: '/api/v1/productos', access: 'session' },
  { group: 'catalogo-modelo', method: 'GET', pattern: '/api/v1/productos', access: 'elevated' },
  {
    group: 'catalogo-modelo',
    method: 'PATCH',
    pattern: '/api/v1/productos/:id',
    access: 'elevated',
  },

  // Catálogo variante.
  {
    group: 'catalogo-variante',
    method: 'POST',
    pattern: '/api/v1/skus/:id/promover',
    access: 'session',
  },
  {
    group: 'catalogo-variante',
    method: 'POST',
    pattern: '/api/v1/skus/:id/archivar',
    access: 'session',
  },
  { group: 'catalogo-variante', method: 'GET', pattern: '/api/v1/skus/:id', access: 'session' },
  { group: 'catalogo-variante', method: 'POST', pattern: '/api/v1/skus', access: 'session' },
  { group: 'catalogo-variante', method: 'GET', pattern: '/api/v1/skus', access: 'session' },
  // F8: completar un BORRADOR va con sesión de dispositivo; el handler exige
  // elevación para editar un SKU que ya está ACTIVO.
  { group: 'catalogo-variante', method: 'PATCH', pattern: '/api/v1/skus/:id', access: 'session' },

  // Stock.
  { group: 'stock', method: 'POST', pattern: '/api/v1/movimientos', access: 'session' },

  // Catálogos operativos y de unidades.
  { group: 'catalogos', method: 'GET', pattern: '/api/v1/categorias', access: 'session' },
  { group: 'catalogos', method: 'POST', pattern: '/api/v1/categorias', access: 'session' },
  { group: 'catalogos', method: 'GET', pattern: '/api/v1/unidades', access: 'session' },
  { group: 'catalogos', method: 'POST', pattern: '/api/v1/unidades', access: 'elevated' },
  { group: 'catalogos', method: 'GET', pattern: '/api/v1/ubicaciones', access: 'session' },
  { group: 'catalogos', method: 'POST', pattern: '/api/v1/ubicaciones', access: 'session' },

  // Experiencia: el preset y la actividad son de operador; el nivel y su
  // historial son de administración.
  { group: 'experiencia', method: 'GET', pattern: '/api/v1/experience/history', access: 'elevated' },
  { group: 'experiencia', method: 'PUT', pattern: '/api/v1/experience/preset', access: 'session' },
  { group: 'experiencia', method: 'POST', pattern: '/api/v1/experience/activity', access: 'session' },
  { group: 'experiencia', method: 'PUT', pattern: '/api/v1/experience', access: 'elevated' },
  { group: 'experiencia', method: 'GET', pattern: '/api/v1/experience', access: 'session' },

  // Autoguardado.
  { group: 'autoguardado', method: 'GET', pattern: '/api/v1/autoguardados', access: 'session' },
  { group: 'autoguardado', method: 'POST', pattern: '/api/v1/autoguardados', access: 'session' },
  {
    group: 'autoguardado',
    method: 'PATCH',
    pattern: '/api/v1/autoguardados/:id',
    access: 'session',
  },
  {
    group: 'autoguardado',
    method: 'DELETE',
    pattern: '/api/v1/autoguardados/:id',
    access: 'session',
  },

  // Lotes.
  { group: 'lotes', method: 'POST', pattern: '/api/v1/lotes', access: 'session' },
  { group: 'lotes', method: 'GET', pattern: '/api/v1/lotes', access: 'session' },
  {
    group: 'lotes',
    method: 'POST',
    pattern: '/api/v1/lotes/:id/reintentar',
    access: 'session',
  },
  { group: 'lotes', method: 'POST', pattern: '/api/v1/lotes/:id/cancelar', access: 'session' },
  { group: 'lotes', method: 'GET', pattern: '/api/v1/lotes/:id/eventos', access: 'session' },
  { group: 'lotes', method: 'GET', pattern: '/api/v1/lotes/:id/items', access: 'session' },
  { group: 'lotes', method: 'GET', pattern: '/api/v1/lotes/:id', access: 'session' },

  // Operación.
  { group: 'operacion', method: 'GET', pattern: '/api/v1/metrics/latencies', access: 'elevated' },
  { group: 'operacion', method: 'POST', pattern: '/api/v1/maintenance/purge', access: 'elevated' },
] as const;

function escapeSegment(segment: string): string {
  return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Convierte `:param` en un segmento arbitrario y escapa el resto. */
export function compilePattern(pattern: string): RegExp {
  const body = pattern
    .split('/')
    .map((segment) => (segment.startsWith(':') ? '[^/]+' : escapeSegment(segment)))
    .join('/');
  return new RegExp(`^${body}/?$`);
}

/**
 * Reglas efectivas para este proceso. `GET /files/:token` solo existe con
 * `R2_MODE=fake`; con `live` la ruta no se monta y debe responder 404 incluso
 * sin sesión.
 */
export function buildSurface(config: Pick<AppConfig, 'r2Mode'>): SurfaceRule[] {
  if (config.r2Mode === 'fake') return [...SURFACE_RULES];
  return SURFACE_RULES.filter((rule) => rule.pattern !== '/files/:token');
}

export interface CompiledRule {
  rule: SurfaceRule;
  regex: RegExp;
}

export function compileSurface(rules: readonly SurfaceRule[]): CompiledRule[] {
  return rules.map((rule) => ({ rule, regex: compilePattern(rule.pattern) }));
}

export function matchSurface(
  compiled: readonly CompiledRule[],
  method: string,
  path: string,
): SurfaceRule | null {
  const upper = method.toUpperCase();
  for (const item of compiled) {
    if (item.rule.method === upper && item.regex.test(path)) return item.rule;
  }
  return null;
}

function isGuardedPath(path: string): boolean {
  return (
    path === '/health' ||
    path.startsWith('/health/') ||
    path === '/api/v1' ||
    path.startsWith('/api/v1/') ||
    path === '/files' ||
    path.startsWith('/files/')
  );
}

/**
 * Falla cerrado. Se monta después de `sessionMiddleware` y antes de los
 * routers: aquí se decide la columna de la matriz, no en cada handler.
 */
export function surfaceMiddleware(config: Pick<AppConfig, 'r2Mode'>): RequestHandler {
  const compiled = compileSurface(buildSurface(config));

  return (req, res, next) => {
    if (!isGuardedPath(req.path)) {
      next();
      return;
    }

    const rule = matchSurface(compiled, req.method, req.path);
    if (!rule) {
      res.status(404).json({ code: 'NO_ENCONTRADO', request_id: req.request_id });
      return;
    }

    if (rule.access === 'public') {
      next();
      return;
    }

    if (!req.sesion) {
      res.status(401).json({ code: 'NO_AUTENTICADO', request_id: req.request_id });
      return;
    }

    if (rule.access === 'elevated' && !sesionElevada(req.sesion)) {
      res.status(403).json({ code: 'ELEVACION_REQUERIDA', request_id: req.request_id });
      return;
    }

    next();
  };
}
