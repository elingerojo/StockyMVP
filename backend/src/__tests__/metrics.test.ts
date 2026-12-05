import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { buildTestApp, elevate, enrol } from './helpers';

/**
 * F3 aceptacion 5: `metrics/latencies` permite contar inferencias por dia sin
 * cuota configurada. En el ambiente delgado (sin base) devuelve el objeto vacio
 * con `modo = fake`; en `dev` las series salen de `capturas.latencia_ms`.
 */
describe('GET /metrics/latencies', () => {
  it('exige sesion y elevacion', async () => {
    const { app, store } = buildTestApp();

    const anonymous = await request(app).get('/api/v1/metrics/latencies');
    expect(anonymous.status).toBe(401);

    const cookie = await enrol(app, store, 'metrics-1');
    const sinElevacion = await request(app)
      .get('/api/v1/metrics/latencies')
      .set('Cookie', cookie);
    expect(sinElevacion.status).toBe(403);

    await elevate(app, cookie);
    const elevada = await request(app)
      .get('/api/v1/metrics/latencies')
      .set('Cookie', cookie);
    expect(elevada.status).toBe(200);
  });

  it('devuelve las series vacias de base y la latencia por ruta en modo fake', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store, 'metrics-2');
    await elevate(app, cookie);

    const response = await request(app)
      .get('/api/v1/metrics/latencies')
      .set('Cookie', cookie);

    expect(response.status).toBe(200);
    expect(response.body.modo).toBe('fake');
    expect(response.body.por_etapa).toEqual([]);
    expect(response.body.inferencias_por_dia).toEqual([]);
    // F7: `por_ruta` sale del registro en memoria del proceso, no de la base.
    expect(Array.isArray(response.body.por_ruta)).toBe(true);
  });

  it('persiste latencia_ms en la captura', async () => {
    const { app, store, captures } = buildTestApp();
    const cookie = await enrol(app, store, 'metrics-3');

    const response = await request(app)
      .post('/api/v1/capturas')
      .set('Cookie', cookie)
      .field('client_captura_id', 'metrics-captura-1')
      .attach('photo', Buffer.from('stocky-test-photo'), {
        filename: 'photo.jpg',
        contentType: 'image/jpeg',
      });

    expect(response.status).toBe(201);
    const stored = await captures.get(response.body.captura_id);
    expect(stored?.latencia_ms).toMatchObject({
      vision: expect.any(Number),
      busqueda: expect.any(Number),
      decision: expect.any(Number),
      total: expect.any(Number),
    });
  });
});
