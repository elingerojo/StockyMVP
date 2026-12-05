import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { buildTestApp, elevate, enrol } from './helpers';

describe('auth: invitation, session and elevation', () => {
  it('serves health without a cookie', async () => {
    const { app } = buildTestApp();
    const response = await request(app).get('/health');
    expect(response.status).toBe(200);
  });

  it('requires a session for device routes', async () => {
    const { app } = buildTestApp();
    const response = await request(app).post('/api/v1/capturas').field('client_captura_id', 'x');
    expect(response.status).toBe(401);
    expect(response.body.code).toBe('NO_AUTENTICADO');
  });

  it('answers 401 for enrolar without an invitation token', async () => {
    const { app } = buildTestApp();
    const response = await request(app).post('/api/v1/auth/enrolar').send({ etiqueta: 'd' });
    expect(response.status).toBe(401);
    expect(response.body.code).toBe('INVITACION_INVALIDA');
  });

  it('consumes an invitation exactly once under two simultaneous tabs', async () => {
    const { app, store } = buildTestApp();
    const invitacion = await store.createInvitacion('dev-race', 72);

    const [first, second] = await Promise.all([
      request(app).post('/api/v1/auth/enrolar').send({ token: invitacion.token, etiqueta: 'dev-race' }),
      request(app).post('/api/v1/auth/enrolar').send({ token: invitacion.token, etiqueta: 'dev-race' }),
    ]);

    expect([first.status, second.status].sort((a, b) => a - b)).toEqual([201, 401]);
    // Una sola sesión, aunque las dos pestañas hayan visto el mismo enlace.
    expect((await store.listDispositivos()).length).toBe(1);
  });

  it('consumes an invitation exactly once and sets a hardened cookie', async () => {
    const { app, store } = buildTestApp();
    const invitacion = await store.createInvitacion('dev-1', 72);

    const first = await request(app)
      .post('/api/v1/auth/enrolar')
      .send({ token: invitacion.token, etiqueta: 'dev-1' });
    expect(first.status).toBe(201);

    const raw = first.headers['set-cookie'];
    const list = Array.isArray(raw) ? raw : [raw];
    const header = list.join(';');
    expect(header).toContain('HttpOnly');
    expect(header).toContain('Secure');
    expect(header).toContain('SameSite=Lax');
    expect(header).toContain('Path=/');
    expect(JSON.stringify(first.body)).not.toContain(invitacion.token);

    const second = await request(app)
      .post('/api/v1/auth/enrolar')
      .send({ token: invitacion.token, etiqueta: 'dev-1' });
    expect(second.status).toBe(401);
  });

  it('requires elevation for admin routes', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store, 'dev-1');

    const before = await request(app).get('/api/v1/auth/dispositivos').set('Cookie', cookie);
    expect(before.status).toBe(403);
    expect(before.body.code).toBe('ELEVACION_REQUERIDA');

    await elevate(app, cookie);
    const after = await request(app).get('/api/v1/auth/dispositivos').set('Cookie', cookie);
    expect(after.status).toBe(200);
    expect(Array.isArray(after.body.dispositivos)).toBe(true);
  });

  it('revokes one device without affecting the other', async () => {
    const { app, store } = buildTestApp();
    const cookie1 = await enrol(app, store, 'dev-1');
    const cookie2 = await enrol(app, store, 'dev-2');
    await elevate(app, cookie1);

    const devices = await store.listDispositivos();
    const target = devices.find((device) => device.etiqueta === 'dev-1');
    expect(target).toBeDefined();

    const deletion = await request(app)
      .delete(`/api/v1/auth/dispositivos/${target?.id}`)
      .set('Cookie', cookie1);
    expect(deletion.status).toBe(200);

    const revoked = await request(app).get('/api/v1/auth/sesion').set('Cookie', cookie1);
    expect(revoked.status).toBe(401);

    const alive = await request(app).get('/api/v1/auth/sesion').set('Cookie', cookie2);
    expect(alive.status).toBe(200);
  });
});
