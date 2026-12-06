import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { buildTestApp, elevate, enrol } from './helpers';
import {
  SURFACE_RULES,
  buildSurface,
  compilePattern,
  compileSurface,
  matchSurface,
} from '../auth/surface';

/**
 * F1, aceptación 14: la matriz de `00-referencia.md` §3 se recorre grupo por
 * grupo. La columna de cada ruta se decide en un solo middleware; ninguna ruta
 * bajo `/api/v1` entra sin estar declarada.
 */
describe('API surface allowlist', () => {
  it('declares every rule with a known access column and no duplicate route', () => {
    const seen = new Set<string>();
    for (const rule of SURFACE_RULES) {
      expect(['public', 'session', 'elevated']).toContain(rule.access);
      expect(rule.pattern.startsWith('/')).toBe(true);
      const key = `${rule.method} ${rule.pattern}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
      expect(() => compilePattern(rule.pattern)).not.toThrow();
    }
    const groups = new Set(SURFACE_RULES.map((rule) => rule.group));
    expect(groups).toEqual(
      new Set([
        'salud',
        'sesion',
        'capturas',
        'fotos',
        'catalogo-modelo',
        'catalogo-variante',
        'stock',
        'catalogos',
        'experiencia',
        'autoguardado',
        'lotes',
        'operacion',
      ]),
    );
  });

  it('matches exact segments, not prefixes', () => {
    const compiled = compileSurface(SURFACE_RULES);
    expect(matchSurface(compiled, 'GET', '/api/v1/capturas')?.access).toBe('elevated');
    expect(matchSurface(compiled, 'POST', '/api/v1/capturas')?.access).toBe('session');
    expect(matchSurface(compiled, 'GET', '/api/v1/capturas-extra')).toBeNull();
    expect(matchSurface(compiled, 'GET', '/api/v1/lotes/abc/items')?.access).toBe('session');
    expect(matchSurface(compiled, 'GET', '/api/v1/lotes/abc/items/extra')).toBeNull();
  });

  it('declares the draft alta gate as a session route', () => {
    const compiled = compileSurface(SURFACE_RULES);
    expect(matchSurface(compiled, 'POST', '/api/v1/productos/borrador')?.access).toBe('session');
    expect(matchSurface(compiled, 'POST', '/api/v1/productos/borrador/extra')).toBeNull();
    // Un GET cae en el patrón declarado `/productos/:id`, no en una puerta nueva.
    expect(matchSurface(compiled, 'GET', '/api/v1/productos/borrador')?.pattern).toBe(
      '/api/v1/productos/:id',
    );
  });

  it('drops GET /files/:token when R2_MODE=live', () => {
    expect(buildSurface({ r2Mode: 'fake' }).some((rule) => rule.pattern === '/files/:token')).toBe(
      true,
    );
    expect(buildSurface({ r2Mode: 'live' }).some((rule) => rule.pattern === '/files/:token')).toBe(
      false,
    );
  });

  it('serves health without a cookie', async () => {
    const { app } = buildTestApp();
    const response = await request(app).get('/health');
    expect(response.status).toBe(200);
  });

  it('rejects a device route without a session', async () => {
    const { app } = buildTestApp();
    const response = await request(app)
      .post('/api/v1/capturas')
      .field('client_captura_id', 'x');
    expect(response.status).toBe(401);
    expect(response.body.code).toBe('NO_AUTENTICADO');
  });

  it('rejects an admin route without elevation and accepts it after elevating', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store, 'surface-1');

    const before = await request(app).get('/api/v1/capturas').set('Cookie', cookie);
    expect(before.status).toBe(403);
    expect(before.body.code).toBe('ELEVACION_REQUERIDA');

    await elevate(app, cookie);
    const after = await request(app).get('/api/v1/capturas').set('Cookie', cookie);
    expect(after.status).toBe(200);
  });

  it('applies the declared column to the experience routes (F8)', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store, 'surface-2');

    const withoutSession = await request(app).put('/api/v1/experience').send({});
    expect(withoutSession.status).toBe(401);

    const withoutElevation = await request(app)
      .put('/api/v1/experience')
      .set('Cookie', cookie)
      .send({ nivel: 'intermedio' });
    expect(withoutElevation.status).toBe(403);

    await elevate(app, cookie);
    const elevated = await request(app)
      .put('/api/v1/experience')
      .set('Cookie', cookie)
      .send({ nivel: 'intermedio' });
    // Elevada: el router de F8 escribe el nivel persistente.
    expect(elevated.status).toBe(200);
    expect(elevated.body.nivel.persistente).toBe('intermedio');
  });

  it('fails closed for an undeclared route under /api/v1', async () => {
    const { app } = buildTestApp();
    const response = await request(app).get('/api/v1/no-existe');
    expect(response.status).toBe(404);
    expect(response.body.code).toBe('NO_ENCONTRADO');
  });

  it('reaches POST /auth/enrolar without a session but validates its token', async () => {
    const { app } = buildTestApp();
    const response = await request(app).post('/api/v1/auth/enrolar').send({ etiqueta: 'dev' });
    expect(response.status).toBe(401);
    expect(response.body.code).toBe('INVITACION_INVALIDA');
  });

  it('requires a session for GET /files/:token in fake mode', async () => {
    const { app, store } = buildTestApp();
    const anonymous = await request(app).get('/files/opaque-token');
    expect(anonymous.status).toBe(401);

    const cookie = await enrol(app, store, 'surface-3');
    const authenticated = await request(app).get('/files/opaque-token').set('Cookie', cookie);
    expect(authenticated.status).toBe(404);
  });

  it('does not mount GET /files/:token in live mode', async () => {
    const { app } = buildTestApp({ R2_MODE: 'live' });
    const response = await request(app).get('/files/opaque-token');
    expect(response.status).toBe(404);
  });
});
