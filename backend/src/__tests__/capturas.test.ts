import { describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { buildTestApp, enrol, PHOTO } from './helpers';
import { fakeColorLabForBytes, fakeEmbeddingForBytes } from '../vision/fake';

function capture(app: Express, cookie: string, clientId: string, bytes: Buffer = PHOTO) {
  return request(app)
    .post('/api/v1/capturas')
    .set('Cookie', cookie)
    .field('client_captura_id', clientId)
    .attach('photo', bytes, { filename: 'photo.png', contentType: 'image/png' });
}

function assertRounded(value: number): void {
  expect(Math.abs(value * 10000 - Math.round(value * 10000))).toBeLessThan(1e-6);
}

describe('POST /capturas contract and decision', () => {
  it('returns cold_start on an empty base and never leaks the vector', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store);

    const response = await capture(app, cookie, 'c1');
    expect(response.status).toBe(201);
    expect(response.body.motivo).toBe('cold_start');
    expect(response.body.salida).toBe('ALTA_MANUAL');
    expect(response.body.flags).toEqual({ puede_lote: false, puede_catalogo: true });
    expect(response.body.candidatos).toEqual([]);
    expect(JSON.stringify(response.body)).not.toContain('embedding');
  });

  it('enables puede_lote from intermedio', async () => {
    const { app, store, experience } = buildTestApp();
    const cookie = await enrol(app, store);
    experience.setNivel('intermedio');

    const response = await capture(app, cookie, 'c2');
    expect(response.body.flags.puede_lote).toBe(true);
  });

  it('identifies a matching SKU as E0_V', async () => {
    const { app, store, candidate } = buildTestApp();
    const cookie = await enrol(app, store);
    const bytes = Buffer.from('known-sku-photo');
    const color = fakeColorLabForBytes(bytes);

    candidate.seedSku({
      skuId: 'sku-1',
      productoId: 'prod-1',
      embedding: fakeEmbeddingForBytes(bytes),
      colorLab: color,
      skuColorLab: color,
      codigo: 'P-1',
      nombre: 'Candelabro',
    });

    const response = await capture(app, cookie, 'c3', bytes);
    expect(response.body.decision).toBe('PRODUCTOS');
    expect(response.body.motivo).toBe('coincidencia_variante');
    expect(response.body.salida).toBe('E0_V');
    expect(response.body.candidatos[0].nivel).toBe('SKU');
  });

  it('never proposes a BORRADOR reference', async () => {
    const { app, store, candidate } = buildTestApp();
    const cookie = await enrol(app, store);
    const bytes = Buffer.from('borrador-photo');

    candidate.seed([
      {
        nivel: 'SKU',
        ownerId: 'sku-borrador',
        productoId: 'prod-1',
        estadoCatalogo: 'BORRADOR',
        embedding: fakeEmbeddingForBytes(bytes),
        colorLab: fakeColorLabForBytes(bytes),
      },
    ]);

    const response = await capture(app, cookie, 'c4', bytes);
    expect(response.body.motivo).toBe('cold_start');
    expect(response.body.candidatos).toEqual([]);
  });

  it('is idempotent by client_captura_id', async () => {
    const { app, store, captures } = buildTestApp();
    const cookie = await enrol(app, store);

    const first = await capture(app, cookie, 'same-id');
    const second = await capture(app, cookie, 'same-id');
    expect(second.body.captura_id).toBe(first.body.captura_id);
    expect((await captures.list(10)).length).toBe(1);
  });

  it('keeps identical metrics across experience levels', async () => {
    const { app, store, candidate, experience } = buildTestApp();
    const cookie = await enrol(app, store);
    const bytes = Buffer.from('metrics-photo');
    const color = fakeColorLabForBytes(bytes);
    candidate.seedSku({
      skuId: 'sku-m',
      productoId: 'prod-m',
      embedding: fakeEmbeddingForBytes(bytes),
      colorLab: color,
      skuColorLab: color,
    });

    const asBeginner = await capture(app, cookie, 'm1', bytes);
    experience.setNivel('intermedio');
    const asIntermediate = await capture(app, cookie, 'm2', bytes);

    expect(asIntermediate.body.metricas).toEqual(asBeginner.body.metricas);
    const metricas = asBeginner.body.metricas as Record<string, number>;
    for (const key of ['s1', 'gap', 'std', 'range']) {
      assertRounded(metricas[key] ?? 0);
    }
  });

  it('records derivado as a pending triage without identity', async () => {
    const { app, store, captures } = buildTestApp();
    const cookie = await enrol(app, store);
    const created = await capture(app, cookie, 'c-feedback');

    const feedback = await request(app)
      .post(`/api/v1/capturas/${created.body.captura_id}/feedback`)
      .set('Cookie', cookie)
      .send({ resultado: 'derivado' });
    expect(feedback.status).toBe(200);

    const pendientes = await captures.listPendientes();
    expect(pendientes.length).toBe(1);
  });

  it('reuses the stored embedding on drilldown without mutating the capture', async () => {
    const { app, store, candidate, captures } = buildTestApp();
    const cookie = await enrol(app, store);
    const bytes = Buffer.from('drill-photo');
    const created = await capture(app, cookie, 'c-drill', bytes);
    const categoriaId = '22222222-2222-4222-8222-222222222222';

    candidate.seed([
      {
        nivel: 'CATEGORIA',
        ownerId: categoriaId,
        categoriaId,
        embedding: fakeEmbeddingForBytes(bytes),
        colorLab: fakeColorLabForBytes(bytes),
      },
    ]);

    const drilldown = await request(app)
      .post(`/api/v1/capturas/${created.body.captura_id}/drilldown`)
      .set('Cookie', cookie)
      .send({ categoria_id: categoriaId });
    expect(drilldown.status).toBe(200);
    expect(captures.drilldownsOf(created.body.captura_id).length).toBe(1);

    const after = await captures.get(created.body.captura_id);
    expect(after?.salida).toBe(created.body.salida);
  });
});
