import { describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { depurarFotoIds } from '@stocky/shared';
import { buildTestApp, elevate, enrol, PHOTO } from './helpers';
import { FakeObjectStorage } from '../storage/fake';

function capture(app: Express, cookie: string, clientId: string, bytes: Buffer = PHOTO) {
  return request(app)
    .post('/api/v1/capturas')
    .set('Cookie', cookie)
    .field('client_captura_id', clientId)
    .attach('photo', bytes, { filename: 'photo.png', contentType: 'image/png' });
}

describe('F7 — auditoría, pendientes y mantenimiento', () => {
  it('audita la captura con candidatos por nivel y latencia sin vector', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store);
    await elevate(app, cookie);

    const created = await capture(app, cookie, 'audit-1');
    const listado = await request(app)
      .get('/api/v1/capturas?limit=10')
      .set('Cookie', cookie);

    expect(listado.status).toBe(200);
    const captura = listado.body.capturas.find(
      (item: { captura_id: string }) => item.captura_id === created.body.captura_id,
    );
    expect(captura.decision).toBe('ALTA_MANUAL');
    expect(Array.isArray(captura.candidatos)).toBe(true);
    expect(captura.foto_id).toBeNull();
    expect(captura.medios_retirados_en).toBeNull();
    expect(captura.latencia_ms.total).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(listado.body)).not.toContain('embedding');
  });

  it('devuelve pendientes con antigüedad y resolución sin reescribir la decisión', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store);
    await elevate(app, cookie);
    const created = await capture(app, cookie, 'pend-1');

    await request(app)
      .post(`/api/v1/capturas/${created.body.captura_id}/feedback`)
      .set('Cookie', cookie)
      .send({ resultado: 'derivado' });

    const antes = await request(app)
      .get('/api/v1/capturas?pendientes=1')
      .set('Cookie', cookie);
    expect(antes.status).toBe(200);
    const pendiente = antes.body.capturas.find(
      (item: { captura_id: string }) => item.captura_id === created.body.captura_id,
    );
    expect(pendiente.decision).toBe(created.body.decision);
    expect(pendiente.antiguedad_dias).toBe(0);
    expect(pendiente.medios_retirados).toBe(false);
    expect(pendiente.resuelto).toBe(false);

    await new Promise((resolve) => setTimeout(resolve, 10));
    await request(app)
      .post(`/api/v1/capturas/${created.body.captura_id}/feedback`)
      .set('Cookie', cookie)
      .send({ resultado: 'correcto' });

    const despues = await request(app)
      .get('/api/v1/capturas?pendientes=1')
      .set('Cookie', cookie);
    const resuelto = despues.body.capturas.find(
      (item: { captura_id: string }) => item.captura_id === created.body.captura_id,
    );
    expect(resuelto.resuelto).toBe(true);
    expect(resuelto.decision).toBe(created.body.decision);
  });

  it('filtra la auditoría por decisión y exige elevación', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store);
    await capture(app, cookie, 'filtro-1');
    await capture(app, cookie, 'filtro-2');

    const sinElevar = await request(app).get('/api/v1/capturas').set('Cookie', cookie);
    expect(sinElevar.status).toBe(403);

    await elevate(app, cookie);
    const filtrado = await request(app)
      .get('/api/v1/capturas?decision=ALTA_MANUAL&limit=1')
      .set('Cookie', cookie);
    expect(filtrado.status).toBe(200);
    expect(filtrado.body.capturas.length).toBe(1);
  });

  it('expone p50/p95 por ruta HTTP sin vectores ni binarios', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store);
    await elevate(app, cookie);
    await capture(app, cookie, 'metrica-1');

    const metricas = await request(app)
      .get('/api/v1/metrics/latencies')
      .set('Cookie', cookie);
    expect(metricas.status).toBe(200);
    expect(Array.isArray(metricas.body.por_ruta)).toBe(true);
    const ruta = metricas.body.por_ruta.find(
      (fila: { clave: string }) => fila.clave === 'GET /api/v1/capturas',
    );
    expect(ruta).toBeTruthy();
    expect(ruta.p50).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(metricas.body)).not.toContain('embedding');
  });

  it('el barrido en modo delgado informa sin base y exige elevación', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store);

    const sinElevar = await request(app)
      .post('/api/v1/maintenance/purge')
      .set('Cookie', cookie)
      .send({ modo: 'informe' });
    expect(sinElevar.status).toBe(403);

    await elevate(app, cookie);
    const informe = await request(app)
      .post('/api/v1/maintenance/purge')
      .set('Cookie', cookie)
      .send({ modo: 'informe' });
    expect(informe.status).toBe(200);
    expect(informe.body.modo).toBe('informe');
    expect(informe.body.sin_base).toBe(true);
    expect(informe.body.ciclo.purgados).toBe(0);
  });
});

describe('F7 — helpers puros de retención', () => {
  it('descarta foto_ids que el barrido ya borró al reabrir un autoguardado', () => {
    const existentes = new Set(['a', 'c']);
    expect(depurarFotoIds(['a', 'b', 'c'], existentes)).toEqual(['a', 'c']);
  });

  it('lista solo el prefijo pedido y nunca cruza estanterías', async () => {
    const storage = new FakeObjectStorage();
    await storage.put('dev/tmp/2026/01/01/a', Buffer.from('a'), 'image/jpeg');
    await storage.put('dev/catalogo/2026/01/01/b', Buffer.from('b'), 'image/jpeg');
    expect(await storage.list('dev/tmp/')).toEqual(['dev/tmp/2026/01/01/a']);
  });
});
