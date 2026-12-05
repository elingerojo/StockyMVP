import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { buildSentryEvent, createSentry, parseDsn } from '../observability/sentry';
import { redactForLog, redactText, redactValue } from '../observability/redact';
import { logJson } from '../observability/logger';
import { errorDesdeSqlState, sqlStateOf } from '../observability/sqlstate';
import { buildTestApp, testConfig } from './helpers';

describe('F9 — redacción de logs', () => {
  it('oculta claves sensibles, vectores y binarios', () => {
    const embedding = Array.from({ length: 768 }, (_, index) => index / 768);
    const redactado = redactForLog({
      token: 'invitacion-en-claro',
      authorization: 'Bearer abc.def.ghi',
      DATABASE_URL: 'postgresql://user:secreto@ep.neon.tech/db',
      cookie: '__Host-sesion=abc',
      embedding,
      foto: Buffer.from([1, 2, 3, 4]),
      anidado: { password: 'x', nota: 'hola' },
    });
    const texto = JSON.stringify(redactado);
    expect(texto).not.toContain('invitacion-en-claro');
    expect(texto).not.toContain('secreto');
    expect(texto).not.toContain('abc.def.ghi');
    expect(texto).not.toContain('__Host-sesion=abc');
    expect(redactado.embedding).toBe('[VECTOR 768 dimensiones]');
    expect(redactado.foto).toBe('[BINARIO 4 bytes]');
    expect((redactado.anidado as Record<string, unknown>).password).toBe('[REDACTADO]');
    expect((redactado.anidado as Record<string, unknown>).nota).toBe('hola');
  });

  it('redacta cadenas con URL de conexión y credenciales embebidas', () => {
    const texto = redactText(
      'fallo postgresql://u:p@host/db Authorization: Bearer abc.def token=xyz',
    );
    expect(texto).not.toContain('u:p@host');
    expect(texto).not.toContain('abc.def');
    expect(texto).not.toContain('xyz');
  });

  it('logJson escribe una línea sin el secreto', () => {
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      logJson('error', 'prueba', { token: 'nunca-sale', nota: 'ok' });
      const linea = write.mock.calls[0]?.[0];
      expect(typeof linea).toBe('string');
      const parsed = JSON.parse(String(linea)) as Record<string, unknown>;
      expect(parsed.event).toBe('prueba');
      expect(parsed.token).toBe('[REDACTADO]');
      expect(String(linea)).not.toContain('nunca-sale');
    } finally {
      write.mockRestore();
    }
  });

  it('redactValue respeta el tope de profundidad', () => {
    const profundo = { a: { b: { c: { d: { e: { f: { g: 'x' } } } } } } };
    expect(JSON.stringify(redactValue(profundo))).toContain('PROFUNDIDAD_MAXIMA');
  });
});

describe('F9 — SQLSTATE', () => {
  it('lee el code de un error de pg y lo traduce a un code estable', () => {
    expect(sqlStateOf({ code: '23505' })).toBe('23505');
    const unico = errorDesdeSqlState({ code: '23505' });
    expect(unico?.code).toBe('CONFLICTO');
    expect(unico?.status).toBe(409);
    expect(errorDesdeSqlState({ code: '40P01' })?.code).toBe('BLOQUEO_TRANSITORIO');
    expect(errorDesdeSqlState({ code: '23514' })?.code).toBe('VALIDACION');
  });

  it('no inventa traducción para un error ajeno', () => {
    expect(sqlStateOf(new Error('x'))).toBeNull();
    expect(errorDesdeSqlState({ code: 'XX000' })).toBeNull();
  });
});

describe('F9 — CORS y rate limit', () => {
  it('un origen no permitido recibe 403 con request_id', async () => {
    const { app } = buildTestApp();
    const response = await request(app)
      .get('/api/v1/auth/sesion')
      .set('Origin', 'https://origen-no-permitido.example');
    expect(response.status).toBe(403);
    expect(response.body.code).toBe('ORIGEN_NO_PERMITIDO');
    expect(response.body.request_id).toBeTruthy();
  });

  it('exceder el tope recibe 429 con Retry-After y no cuenta salud', async () => {
    const { app } = buildTestApp({
      RATE_LIMIT_MAX: '2',
      RATE_LIMIT_WINDOW_MS: '60000',
    });
    const primera = await request(app).get('/api/v1/auth/sesion');
    const segunda = await request(app).get('/api/v1/auth/sesion');
    const tercera = await request(app).get('/api/v1/auth/sesion');
    expect(primera.status).toBe(401);
    expect(segunda.status).toBe(401);
    expect(tercera.status).toBe(429);
    expect(tercera.body.code).toBe('DEMASIADAS_PETICIONES');
    expect(Number(tercera.headers['retry-after'])).toBeGreaterThan(0);

    // Las sondas de la plataforma no consumen el cupo.
    for (let i = 0; i < 5; i += 1) {
      const salud = await request(app).get('/health');
      expect(salud.status).toBe(200);
    }
  });
});

describe('F9 — Sentry', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sin SENTRY_DSN no se inicializa y no envía nada', () => {
    const fetchFalso = vi.fn();
    const reporter = createSentry(
      { ...testConfig(), sentryDsn: null, sentryService: 'api' },
      fetchFalso as unknown as typeof fetch,
    );
    expect(reporter.enabled).toBe(false);
    expect(reporter.captureException(new Error('x'))).toBeNull();
    expect(fetchFalso).not.toHaveBeenCalled();
  });

  it('parsea el DSN público en el endpoint de envelopes', () => {
    const parsed = parseDsn('https://public-key@o123.ingest.sentry.io/456');
    expect(parsed).toEqual({
      url: 'https://o123.ingest.sentry.io/api/456/envelope/',
      publicKey: 'public-key',
      projectId: '456',
    });
    expect(parseDsn('no-es-un-dsn')).toBeNull();
  });

  it('envía request_id, service y environment sin secretos ni vectores', () => {
    const llamadas: Array<{ url: string; init?: RequestInit }> = [];
    const fetchFalso = (async (url: string, init?: RequestInit) => {
      llamadas.push({ url, init });
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;

    const reporter = createSentry(
      {
        ...testConfig(),
        sentryDsn: 'https://public-key@o123.ingest.sentry.io/456',
        sentryEnvironment: 'dev',
        sentryService: 'api',
        sentryRelease: 'abc1234',
      },
      fetchFalso,
    );
    expect(reporter.enabled).toBe(true);
    const id = reporter.captureException(new Error('fallo con token=secreto'), {
      request_id: 'req-123',
      route: 'POST /api/v1/capturas',
      method: 'POST',
      status: 500,
      extra: {
        embedding: Array.from({ length: 768 }, () => 0.5),
        token: 'no-sale',
        photo: Buffer.from([1, 2, 3]),
      },
    });
    expect(id).toBeTruthy();

    const llamada = llamadas[0];
    expect(llamada?.url).toBe('https://o123.ingest.sentry.io/api/456/envelope/');
    expect(String((llamada?.init?.headers as Record<string, string>)['x-sentry-auth'])).toContain(
      'public-key',
    );
    const lineas = String(llamada?.init?.body).split('\n');
    expect(lineas).toHaveLength(3);
    const evento = JSON.parse(lineas[2] ?? '{}') as {
      tags: Record<string, string>;
      extra: Record<string, unknown>;
      exception: { values: Array<{ value: string }> };
    };
    expect(evento.tags.request_id).toBe('req-123');
    expect(evento.tags.service).toBe('api');
    expect(evento.tags.environment).toBe('dev');
    expect(evento.extra.token).toBe('[REDACTADO]');
    expect(evento.extra.embedding).toBe('[VECTOR 768 dimensiones]');
    // La clave de una foto ni siquiera viaja: se elimina del evento.
    expect(evento.extra.photo).toBeUndefined();
    expect(evento.exception.values[0]?.value).not.toContain('secreto');
  });

  it('el evento construido no incluye una petición ni el cuerpo', () => {
    const evento = buildSentryEvent(
      new Error('x'),
      { ...testConfig(), sentryService: 'api' },
      { request_id: 'r1', extra: { request: { body: 'foto' } } },
    );
    expect(evento).not.toHaveProperty('request');
    expect(JSON.stringify(evento)).not.toContain('foto');
  });
});
