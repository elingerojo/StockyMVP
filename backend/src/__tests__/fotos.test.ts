import { describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { buildTestApp, enrol } from './helpers';

export const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('stocky-photo'),
]);

export function subirFoto(app: Express, cookie: string, bytes: Buffer = PNG) {
  return request(app)
    .post('/api/v1/fotos')
    .set('Cookie', cookie)
    .attach('photo', bytes, { filename: 'pieza.png', contentType: 'image/png' });
}

describe('POST /fotos and GET /files/:token (fake)', () => {
  it('writes a tmp photo row and serves it through an opaque token', async () => {
    const { app, store, catalog, storage } = buildTestApp();
    const cookie = await enrol(app, store);

    const uploaded = await subirFoto(app, cookie);
    expect(uploaded.status).toBe(201);
    const fotoId = uploaded.body.foto_id as string;
    expect(uploaded.body.url).toBeTypeOf('string');
    expect((uploaded.body.url as string).startsWith('/files/')).toBe(true);
    expect((uploaded.body.url as string).includes(fotoId)).toBe(false);

    const foto = catalog.foto(fotoId);
    expect(foto?.permanente).toBe(false);
    expect(foto?.bucket_key).toMatch(/tmp\//);
    expect(storage.keys()).toContain(foto?.bucket_key);

    const downloaded = await request(app)
      .get(uploaded.body.url as string)
      .set('Cookie', cookie);
    expect(downloaded.status).toBe(200);
    expect(downloaded.headers['content-type']).toBe('image/png');
    expect(Buffer.from(downloaded.body)).toEqual(PNG);
  });

  it('rejects an unknown or tampered token with 404', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store);
    const uploaded = await subirFoto(app, cookie);
    const url = uploaded.body.url as string;

    const tampered = `${url.slice(0, -1)}x`;
    const response = await request(app).get(tampered).set('Cookie', cookie);
    expect(response.status).toBe(404);
  });

  it('leaves no row when the object storage fails', async () => {
    const { app, store, catalog, deps, storage } = buildTestApp();
    const cookie = await enrol(app, store);
    deps.storage.put = async () => {
      throw new Error('r2 caido');
    };

    const response = await subirFoto(app, cookie);
    expect(response.status).toBe(500);
    expect(response.body.code).toBe('ERROR_INTERNO');
    expect(storage.keys()).toEqual([]);
    // Ninguna fila de fotos se creo: la unica foto conocida no existe.
    expect(catalog.foto('00000000-0000-4000-8000-000000000000')).toBeNull();
  });

  it('requires a session for /fotos and /files', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store);
    const uploaded = await subirFoto(app, cookie);

    const sinSesion = await request(app).get(uploaded.body.url as string);
    expect(sinSesion.status).toBe(401);

    const sinSesionSubida = await request(app)
      .post('/api/v1/fotos')
      .attach('photo', PNG, { filename: 'pieza.png', contentType: 'image/png' });
    expect(sinSesionSubida.status).toBe(401);
  });
});
