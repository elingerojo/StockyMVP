import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { buildTestApp, elevate, enrol } from './helpers';
import { fakeColorLabForBytes } from '../vision/fake';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('stocky-alta-photo'),
]);

async function subir(app: Express, cookie: string, bytes: Buffer = PNG): Promise<string> {
  const response = await request(app)
    .post('/api/v1/fotos')
    .set('Cookie', cookie)
    .attach('photo', bytes, { filename: 'pieza.png', contentType: 'image/png' });
  if (response.status !== 201) {
    throw new Error(`upload failed ${response.status}: ${JSON.stringify(response.body)}`);
  }
  return response.body.foto_id as string;
}

function altaBody(fotoIds: string[], suffix: string) {
  return {
    nombre: `Candelabro ${suffix}`,
    categoria_nombre: 'Candelabros',
    foto_ids: fotoIds,
    sku: {
      codigo: `P-${suffix}`,
      atributos: { color: 'oro' },
      precio: 150,
      costo_referencia: 90,
      color_hex: '#AABBCC',
      ubicacion_nombres: ['Bodega A'],
    },
  };
}

function createProducto(app: Express, cookie: string, body: object) {
  return request(app).post('/api/v1/productos').set('Cookie', cookie).send(body);
}

function crearBorrador(app: Express, cookie: string, body: object) {
  return request(app).post('/api/v1/productos/borrador').set('Cookie', cookie).send(body);
}

describe('POST /productos: alta completa, borrador y promoción (F4)', () => {
  it('creates producto and sku ACTIVO with two photos, faltantes vacío and stock 0', async () => {
    const { app, store, catalog, inventory, storage } = buildTestApp();
    const cookie = await enrol(app, store);

    const uno = await subir(app, cookie, Buffer.from('alta-completa-1'));
    const dos = await subir(app, cookie, Buffer.from('alta-completa-2'));
    const response = await createProducto(app, cookie, altaBody([uno, dos], 'A'));

    expect(response.status).toBe(201);
    expect(response.body.estado_catalogo).toBe('ACTIVO');
    expect(response.body.producto_estado).toBe('ACTIVO');
    expect(response.body.faltantes).toEqual([]);

    const skuId = response.body.sku_id as string;
    expect(await inventory.stockOf(skuId)).toBe(0);
    expect(catalog.referenceCount(skuId)).toBe(2);
    expect(catalog.modelIdsOf(skuId).every((id) => id.length > 0)).toBe(true);

    for (const fotoId of [uno, dos]) {
      const foto = catalog.foto(fotoId);
      expect(foto?.permanente).toBe(true);
      expect(foto?.bucket_key).toMatch(/catalogo\//);
      expect(storage.keys()).toContain(foto?.bucket_key);
    }

    const detail = await catalog.getSkuDetail(skuId);
    expect(detail?.estado_catalogo).toBe('ACTIVO');
    expect(detail?.color_lab).not.toBeNull();
  });

  it('reports faltantes fotos with a single image and completes through PATCH', async () => {
    const { app, store, catalog } = buildTestApp();
    const cookie = await enrol(app, store);
    await elevate(app, cookie);

    const uno = await subir(app, cookie, Buffer.from('borrador-1'));
    const response = await createProducto(app, cookie, altaBody([uno], 'B'));

    expect(response.status).toBe(201);
    expect(response.body.estado_catalogo).toBe('BORRADOR');
    expect(response.body.faltantes).toEqual(['fotos']);
    const skuId = response.body.sku_id as string;

    const dos = await subir(app, cookie, Buffer.from('borrador-2'));
    const patch = await request(app)
      .patch(`/api/v1/skus/${skuId}`)
      .set('Cookie', cookie)
      .send({ foto_ids: [dos] });
    expect(patch.status).toBe(200);
    expect(patch.body.estado_catalogo).toBe('BORRADOR');
    expect(patch.body.faltantes).toEqual([]);
    expect(catalog.referenceCount(skuId)).toBe(2);

    const promoted = await request(app)
      .post(`/api/v1/skus/${skuId}/promover`)
      .set('Cookie', cookie);
    expect(promoted.status).toBe(200);
    expect(promoted.body.estado_catalogo).toBe('ACTIVO');
  });

  it('refuses to promote while faltantes is not empty', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store);

    const uno = await subir(app, cookie, Buffer.from('incompleta-1'));
    const response = await createProducto(app, cookie, {
      nombre: 'Caja sin datos',
      categoria_nombre: 'Cajas',
      foto_ids: [uno],
      sku: { atributos: { tamano: 'chico' } },
    });
    expect(response.status).toBe(201);
    expect(response.body.estado_catalogo).toBe('BORRADOR');

    const promoted = await request(app)
      .post(`/api/v1/skus/${response.body.sku_id}/promover`)
      .set('Cookie', cookie);
    expect(promoted.status).toBe(422);
    expect(promoted.body.code).toBe('FALTANTES_PENDIENTES');
    expect(promoted.body.details.faltantes).toContain('codigo');
  });

  it('accepts duplicate attributes in BORRADOR and rejects them in ACTIVO', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store);

    const baseBody = altaBody(
      [await subir(app, cookie, Buffer.from('dup-0-1')), await subir(app, cookie, Buffer.from('dup-0-2'))],
      'D0',
    );
    baseBody.sku.atributos = { color: 'plata' };
    const base = await createProducto(app, cookie, baseBody);
    expect(base.status).toBe(201);
    const productoId = base.body.producto_id as string;

    const variantBody = (suffix: string) => ({
      codigo: `P-${suffix}`,
      atributos: { color: 'oro' },
      precio: 150,
      color_hex: '#AABBCC',
      foto_ids: [`placeholder-${suffix}`],
    });

    const uno = variantBody('D1');
    uno.foto_ids = [
      await subir(app, cookie, Buffer.from('dup-1-1')),
      await subir(app, cookie, Buffer.from('dup-1-2')),
    ];
    const first = await request(app)
      .post(`/api/v1/productos/${productoId}/skus`)
      .set('Cookie', cookie)
      .send(uno);
    expect(first.status).toBe(201);
    expect(first.body.estado_catalogo).toBe('BORRADOR');
    expect(first.body.producto_estado).toBe('ACTIVO');

    const promoted = await request(app)
      .post(`/api/v1/skus/${first.body.sku_id}/promover`)
      .set('Cookie', cookie);
    expect(promoted.status).toBe(200);

    const dos = variantBody('D2');
    dos.foto_ids = [
      await subir(app, cookie, Buffer.from('dup-2-1')),
      await subir(app, cookie, Buffer.from('dup-2-2')),
    ];
    const second = await request(app)
      .post(`/api/v1/productos/${productoId}/skus`)
      .set('Cookie', cookie)
      .send(dos);
    expect(second.status).toBe(201);

    const conflict = await request(app)
      .post(`/api/v1/skus/${second.body.sku_id}/promover`)
      .set('Cookie', cookie);
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('CONFLICTO');
  });

  it('keeps a complete variant in BORRADOR while its parent is BORRADOR', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store);

    const parent = await createProducto(app, cookie, {
      nombre: 'Modelo en borrador',
      categoria_nombre: 'Modelos',
      foto_ids: [await subir(app, cookie, Buffer.from('parent-1'))],
      sku: { atributos: { color: 'blanco' } },
    });
    expect(parent.body.estado_catalogo).toBe('BORRADOR');

    const variant = {
      codigo: 'V-1',
      atributos: { color: 'verde' },
      precio: 20,
      color_hex: '#112233',
      foto_ids: [
        await subir(app, cookie, Buffer.from('variant-1')),
        await subir(app, cookie, Buffer.from('variant-2')),
      ],
    };
    const created = await request(app)
      .post(`/api/v1/productos/${parent.body.producto_id}/skus`)
      .set('Cookie', cookie)
      .send(variant);
    expect(created.status).toBe(201);
    expect(created.body.estado_catalogo).toBe('BORRADOR');
    expect(created.body.producto_estado).toBe('BORRADOR');
    expect(created.body.faltantes).toEqual([]);
  });

  it('rejects identity edits on an ACTIVO SKU', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store);
    await elevate(app, cookie);

    const created = await createProducto(
      app,
      cookie,
      altaBody(
        [await subir(app, cookie, Buffer.from('id-1')), await subir(app, cookie, Buffer.from('id-2'))],
        'ID',
      ),
    );
    const skuId = created.body.sku_id as string;
    const extra = await subir(app, cookie, Buffer.from('id-3'));

    const codigo = await request(app)
      .patch(`/api/v1/skus/${skuId}`)
      .set('Cookie', cookie)
      .send({ codigo: 'OTRO' });
    expect(codigo.status).toBe(422);
    expect(codigo.body.code).toBe('IDENTITY_IMMUTABLE');

    const fotos = await request(app)
      .patch(`/api/v1/skus/${skuId}`)
      .set('Cookie', cookie)
      .send({ foto_ids: [extra] });
    expect(fotos.status).toBe(422);
    expect(fotos.body.code).toBe('IDENTITY_IMMUTABLE');
  });

  it('recomputes skus.color_lab as the medoid of the measured references', async () => {
    const { app, store, catalog } = buildTestApp();
    const cookie = await enrol(app, store);
    const bytesA = Buffer.from('medoid-a');
    const bytesB = Buffer.from('medoid-b');

    const created = await createProducto(app, cookie, altaBody(
      [await subir(app, cookie, bytesA), await subir(app, cookie, bytesB)],
      'M',
    ));
    expect(created.status).toBe(201);

    const detail = await catalog.getSkuDetail(created.body.sku_id as string);
    const expected = [fakeColorLabForBytes(bytesA), fakeColorLabForBytes(bytesB)];
    const matches = expected.some(
      (lab) =>
        detail?.color_lab !== null &&
        lab.every((value, index) => Math.abs(value - (detail?.color_lab?.[index] ?? 0)) < 1e-9),
    );
    expect(matches).toBe(true);
  });
});

describe('POST /productos/borrador: puerta de borradores (alta directa)', () => {
  it('saves a data-only alta as BORRADOR without touching the vision client', async () => {
    const { app, deps, store, catalog } = buildTestApp();
    const cookie = await enrol(app, store);
    const analyze = vi.spyOn(deps.vision, 'analyze');

    const response = await crearBorrador(app, cookie, {
      nombre: 'Pieza sin foto',
      categoria_nombre: 'Cajas',
      foto_ids: [],
      sku: { atributos: {} },
    });

    expect(response.status).toBe(201);
    expect(response.body.estado_catalogo).toBe('BORRADOR');
    expect(response.body.producto_estado).toBe('BORRADOR');
    expect(response.body.faltantes).toEqual(
      expect.arrayContaining(['fotos', 'codigo', 'precio', 'color_hex']),
    );
    expect(analyze).not.toHaveBeenCalled();
    expect(catalog.referenceCount(response.body.sku_id as string)).toBe(0);
  });

  it('keeps a complete alta in BORRADOR while the active gate promotes the same shape', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store);

    const borrador = await crearBorrador(
      app,
      cookie,
      altaBody(
        [
          await subir(app, cookie, Buffer.from('puerta-b-1')),
          await subir(app, cookie, Buffer.from('puerta-b-2')),
        ],
        'PB',
      ),
    );
    expect(borrador.status).toBe(201);
    expect(borrador.body.faltantes).toEqual([]);
    expect(borrador.body.estado_catalogo).toBe('BORRADOR');
    expect(borrador.body.producto_estado).toBe('BORRADOR');

    const activa = await createProducto(
      app,
      cookie,
      altaBody(
        [
          await subir(app, cookie, Buffer.from('puerta-a-1')),
          await subir(app, cookie, Buffer.from('puerta-a-2')),
        ],
        'PA',
      ),
    );
    expect(activa.status).toBe(201);
    expect(activa.body.faltantes).toEqual([]);
    expect(activa.body.estado_catalogo).toBe('ACTIVO');

    // El borrador completo se publica después por la vía normal.
    const promoted = await request(app)
      .post(`/api/v1/skus/${borrador.body.sku_id}/promover`)
      .set('Cookie', cookie);
    expect(promoted.status).toBe(200);
    expect(promoted.body.estado_catalogo).toBe('ACTIVO');
  });
});
