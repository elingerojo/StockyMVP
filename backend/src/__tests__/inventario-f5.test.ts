import { describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { buildTestApp, elevate, enrol, type TestContext } from './helpers';

/**
 * F5 — libro de stock, consulta y edición ligera.
 *
 * Cada criterio de aceptación de `plans/02-fases.md` §F5 queda cubierto aquí
 * contra las rutas reales y los repositorios en memoria, que replican las
 * reglas de la base (stock derivado, identidad inmutable, ciclo de catálogo).
 */

async function subir(app: Express, cookie: string, bytes: string): Promise<string> {
  const response = await request(app)
    .post('/api/v1/fotos')
    .set('Cookie', cookie)
    .attach('photo', Buffer.from(bytes), { filename: 'pieza.png', contentType: 'image/png' });
  if (response.status !== 201) {
    throw new Error(`upload failed ${response.status}: ${JSON.stringify(response.body)}`);
  }
  return response.body.foto_id as string;
}

interface PiezaCreada {
  producto_id: string;
  sku_id: string;
  estado_catalogo: string;
}

async function crearPieza(
  ctx: TestContext,
  cookie: string,
  suffix: string,
  extra: { atributos?: Record<string, string>; precio?: number } = {},
): Promise<PiezaCreada> {
  const uno = await subir(ctx.app, cookie, `f5-${suffix}-1`);
  const dos = await subir(ctx.app, cookie, `f5-${suffix}-2`);
  const response = await request(ctx.app)
    .post('/api/v1/productos')
    .set('Cookie', cookie)
    .send({
      nombre: `Pieza ${suffix}`,
      categoria_nombre: 'Decoracion',
      foto_ids: [uno, dos],
      ubicacion_nombres: ['Bodega F5'],
      sku: {
        codigo: `F5-${suffix}`,
        atributos: extra.atributos ?? { color: suffix.toLowerCase() },
        precio: extra.precio ?? 100,
        costo_referencia: 40,
        color_hex: '#AABBCC',
      },
    });
  if (response.status !== 201) {
    throw new Error(`alta failed ${response.status}: ${JSON.stringify(response.body)}`);
  }
  return {
    producto_id: response.body.producto_id as string,
    sku_id: response.body.sku_id as string,
    estado_catalogo: response.body.estado_catalogo as string,
  };
}

function movimiento(
  app: Express,
  cookie: string,
  body: Record<string, unknown>,
) {
  return request(app).post('/api/v1/movimientos').set('Cookie', cookie).send(body);
}

describe('libro de stock (F5)', () => {
  it('entrada sobre 0 deja 1, venta deja 0 y la venta desde 0 devuelve 409', async () => {
    const ctx = buildTestApp();
    const cookie = await enrol(ctx.app, ctx.store);
    const pieza = await crearPieza(ctx, cookie, 'LEDGER');
    expect(pieza.estado_catalogo).toBe('ACTIVO');

    const entrada = await movimiento(ctx.app, cookie, {
      sku_id: pieza.sku_id,
      tipo: 'entrada',
      cantidad: 1,
      client_movimiento_id: 'mov-f5-1',
    });
    expect(entrada.status).toBe(201);
    expect(entrada.body.stock).toBe(1);
    expect(entrada.body.movimiento.precio_unitario_momento).toBe(100);

    const venta = await movimiento(ctx.app, cookie, {
      sku_id: pieza.sku_id,
      tipo: 'venta',
      cantidad: 1,
      client_movimiento_id: 'mov-f5-2',
    });
    expect(venta.status).toBe(201);
    expect(venta.body.stock).toBe(0);

    const negativa = await movimiento(ctx.app, cookie, {
      sku_id: pieza.sku_id,
      tipo: 'venta',
      cantidad: 1,
      client_movimiento_id: 'mov-f5-3',
    });
    expect(negativa.status).toBe(409);
    expect(negativa.body.code).toBe('STOCK_INSUFICIENTE');
    expect(await ctx.inventory.stockOf(pieza.sku_id)).toBe(0);
  });

  it('reenviar el mismo client_movimiento_id no cambia el stock', async () => {
    const ctx = buildTestApp();
    const cookie = await enrol(ctx.app, ctx.store);
    const pieza = await crearPieza(ctx, cookie, 'REPLAY');
    const body = {
      sku_id: pieza.sku_id,
      tipo: 'entrada',
      cantidad: 3,
      client_movimiento_id: 'mov-replay',
    };

    const first = await movimiento(ctx.app, cookie, body);
    expect(first.status).toBe(201);
    const second = await movimiento(ctx.app, cookie, body);
    expect(second.status).toBe(200);
    expect(second.body.movimiento.id).toBe(first.body.movimiento.id);
    expect(second.body.stock).toBe(3);
    expect(await ctx.inventory.stockOf(pieza.sku_id)).toBe(3);
  });

  it('rechaza un movimiento sobre SKU BORRADOR sin escribir fila', async () => {
    const ctx = buildTestApp();
    const cookie = await enrol(ctx.app, ctx.store);
    const uno = await subir(ctx.app, cookie, 'borrador-f5');
    const alta = await request(ctx.app)
      .post('/api/v1/productos')
      .set('Cookie', cookie)
      .send({
        nombre: 'Pieza incompleta F5',
        categoria_nombre: 'Decoracion',
        foto_ids: [uno],
        sku: { atributos: { color: 'gris' } },
      });
    expect(alta.status).toBe(201);
    expect(alta.body.estado_catalogo).toBe('BORRADOR');

    const response = await movimiento(ctx.app, cookie, {
      sku_id: alta.body.sku_id,
      tipo: 'entrada',
      cantidad: 1,
      client_movimiento_id: 'mov-borrador',
    });
    expect(response.status).toBe(409);
    expect(response.body.code).toBe('SKU_NO_ACTIVO');
    expect(await ctx.inventory.stockOf(alta.body.sku_id)).toBe(0);
  });

  it('cambiar el precio no reescribe el snapshot de movimientos anteriores', async () => {
    const ctx = buildTestApp();
    const cookie = await enrol(ctx.app, ctx.store);
    await elevate(ctx.app, cookie);
    const pieza = await crearPieza(ctx, cookie, 'SNAPSHOT', { precio: 100 });

    const entrada = await movimiento(ctx.app, cookie, {
      sku_id: pieza.sku_id,
      tipo: 'entrada',
      cantidad: 1,
      client_movimiento_id: 'mov-snapshot',
    });
    expect(entrada.status).toBe(201);

    const patch = await request(ctx.app)
      .patch(`/api/v1/skus/${pieza.sku_id}`)
      .set('Cookie', cookie)
      .send({ precio: 250 });
    expect(patch.status).toBe(200);

    const movement = await ctx.inventory.findMovementByClientId('mov-snapshot');
    expect(movement?.precio_unitario_momento).toBe(100);

    const segundo = await movimiento(ctx.app, cookie, {
      sku_id: pieza.sku_id,
      tipo: 'entrada',
      cantidad: 1,
      client_movimiento_id: 'mov-snapshot-2',
    });
    expect(segundo.body.movimiento.precio_unitario_momento).toBe(250);
  });
});

describe('edición ligera (F5)', () => {
  it('PATCH /skus deja fila en sku_ediciones y no toca referencias ni movimientos', async () => {
    const ctx = buildTestApp();
    const cookie = await enrol(ctx.app, ctx.store);
    await elevate(ctx.app, cookie);
    const pieza = await crearPieza(ctx, cookie, 'EDIT');

    const patch = await request(ctx.app)
      .patch(`/api/v1/skus/${pieza.sku_id}`)
      .set('Cookie', cookie)
      .send({ precio: 180, atributos: { color: 'oro', tamano: 'grande' } });
    expect(patch.status).toBe(200);
    expect(patch.body.estado_catalogo).toBe('ACTIVO');

    const ediciones = ctx.catalog.edicionesDe(pieza.sku_id);
    expect(ediciones).toHaveLength(1);
    expect(ediciones[0]?.campos).toEqual(expect.arrayContaining(['precio', 'atributos']));
    expect(ediciones[0]?.antes).toMatchObject({ precio: 100 });
    expect(ediciones[0]?.despues).toMatchObject({ precio: 180 });
    expect(ctx.catalog.referenceCount(pieza.sku_id)).toBe(2);
  });

  it('PATCH /productos deja fila en producto_ediciones y se refleja en sus SKU', async () => {
    const ctx = buildTestApp();
    const cookie = await enrol(ctx.app, ctx.store);
    await elevate(ctx.app, cookie);
    const pieza = await crearPieza(ctx, cookie, 'PRODEDIT');

    const categorias = await request(ctx.app)
      .get('/api/v1/categorias')
      .set('Cookie', cookie);
    const nueva = categorias.body.categorias.find(
      (categoria: { nombre: string }) => categoria.nombre === 'Decoracion',
    );

    const patch = await request(ctx.app)
      .patch(`/api/v1/productos/${pieza.producto_id}`)
      .set('Cookie', cookie)
      .send({ nombre: 'Pieza renombrada', categoria_id: nueva.id });
    expect(patch.status).toBe(200);
    expect(patch.body.producto.nombre).toBe('Pieza renombrada');

    // El alta completa deja una fila de promoción; la manual es la del PATCH.
    const ediciones = ctx.catalog
      .edicionesDeProducto(pieza.producto_id)
      .filter((edicion) => edicion.origen === 'manual');
    expect(ediciones).toHaveLength(1);
    expect(ediciones[0]?.campos).toEqual(expect.arrayContaining(['nombre', 'categoria_id']));

    const detalle = await ctx.catalog.getSkuDetail(pieza.sku_id);
    expect(detalle?.nombre_producto).toBe('Pieza renombrada');
    expect(detalle?.atributos).toMatchObject({ color: 'prodedit' });
  });

  it('rechaza identidad en un SKU ACTIVO y acepta añadir foto a un BORRADOR', async () => {
    const ctx = buildTestApp();
    const cookie = await enrol(ctx.app, ctx.store);
    await elevate(ctx.app, cookie);
    const pieza = await crearPieza(ctx, cookie, 'IDENTITY');
    const extra = await subir(ctx.app, cookie, 'identity-extra');

    const fotos = await request(ctx.app)
      .patch(`/api/v1/skus/${pieza.sku_id}`)
      .set('Cookie', cookie)
      .send({ foto_ids: [extra] });
    expect(fotos.status).toBe(422);
    expect(fotos.body.code).toBe('IDENTITY_IMMUTABLE');

    const producto = await request(ctx.app)
      .patch(`/api/v1/skus/${pieza.sku_id}`)
      .set('Cookie', cookie)
      .send({ producto_id: pieza.producto_id });
    expect(producto.status).toBe(422);
    expect(producto.body.code).toBe('IDENTITY_IMMUTABLE');

    const borradorFoto = await subir(ctx.app, cookie, 'borrador-edit-1');
    const borrador = await request(ctx.app)
      .post('/api/v1/productos')
      .set('Cookie', cookie)
      .send({
        nombre: 'Borrador editable',
        categoria_nombre: 'Decoracion',
        foto_ids: [borradorFoto],
        sku: {
          codigo: 'F5-BORRADOR',
          precio: 10,
          color_hex: '#112233',
          atributos: {},
        },
      });
    expect(borrador.status).toBe(201);
    expect(borrador.body.faltantes).toEqual(['fotos']);

    const segunda = await subir(ctx.app, cookie, 'borrador-edit-2');
    const patch = await request(ctx.app)
      .patch(`/api/v1/skus/${borrador.body.sku_id}`)
      .set('Cookie', cookie)
      .send({ foto_ids: [segunda] });
    expect(patch.status).toBe(200);
    expect(patch.body.faltantes).toEqual([]);
  });

  it('no cambia la unidad de un SKU con stock distinto de cero', async () => {
    const ctx = buildTestApp();
    const cookie = await enrol(ctx.app, ctx.store);
    await elevate(ctx.app, cookie);
    const pieza = await crearPieza(ctx, cookie, 'UNIDAD');

    const unidades = await request(ctx.app).get('/api/v1/unidades').set('Cookie', cookie);
    const caja = unidades.body.unidades.find(
      (unidad: { codigo: string }) => unidad.codigo === 'caja',
    );

    const conStockCero = await request(ctx.app)
      .patch(`/api/v1/skus/${pieza.sku_id}`)
      .set('Cookie', cookie)
      .send({ unidad_id: caja.id });
    expect(conStockCero.status).toBe(200);

    await movimiento(ctx.app, cookie, {
      sku_id: pieza.sku_id,
      tipo: 'entrada',
      cantidad: 2,
      client_movimiento_id: 'mov-unidad',
    });

    const conStock = await request(ctx.app)
      .patch(`/api/v1/skus/${pieza.sku_id}`)
      .set('Cookie', cookie)
      .send({ unidad_id: caja.id });
    expect(conStock.status).toBe(422);
  });
});

describe('consulta y ciclo de catálogo (F5)', () => {
  it('GET /skus pagina, filtra y devuelve el stock derivado', async () => {
    const ctx = buildTestApp();
    const cookie = await enrol(ctx.app, ctx.store);
    const pieza = await crearPieza(ctx, cookie, 'LISTA');

    await movimiento(ctx.app, cookie, {
      sku_id: pieza.sku_id,
      tipo: 'entrada',
      cantidad: 4,
      client_movimiento_id: 'mov-lista',
    });

    const listado = await request(ctx.app)
      .get('/api/v1/skus?q=F5-LISTA')
      .set('Cookie', cookie);
    expect(listado.status).toBe(200);
    expect(listado.body.total).toBe(1);
    expect(listado.body.items[0]).toMatchObject({ id: pieza.sku_id, stock: 4 });
    expect(listado.body.limit).toBe(20);
    expect(listado.body.offset).toBe(0);

    const filtrado = await request(ctx.app)
      .get('/api/v1/skus?estado_catalogo=BORRADOR')
      .set('Cookie', cookie);
    expect(filtrado.status).toBe(200);
    expect(filtrado.body.total).toBe(0);
  });

  it('la ficha muestra stock derivado y el historial en orden descendente', async () => {
    const ctx = buildTestApp();
    const cookie = await enrol(ctx.app, ctx.store);
    const pieza = await crearPieza(ctx, cookie, 'FICHA');

    await movimiento(ctx.app, cookie, {
      sku_id: pieza.sku_id,
      tipo: 'entrada',
      cantidad: 5,
      client_movimiento_id: 'mov-ficha-1',
    });
    await movimiento(ctx.app, cookie, {
      sku_id: pieza.sku_id,
      tipo: 'venta',
      cantidad: 2,
      client_movimiento_id: 'mov-ficha-2',
    });

    const ficha = await request(ctx.app)
      .get(`/api/v1/skus/${pieza.sku_id}`)
      .set('Cookie', cookie);
    expect(ficha.status).toBe(200);
    expect(ficha.body.stock).toBe(3);
    expect(ficha.body.sku.codigo).toBe('F5-FICHA');
    expect(ficha.body.movimientos).toHaveLength(2);
    expect(ficha.body.movimientos[0].client_movimiento_id).toBe('mov-ficha-2');
    expect(ficha.body.movimientos[1].client_movimiento_id).toBe('mov-ficha-1');
    expect(ficha.body.ubicaciones).toHaveLength(1);
    expect(ficha.body.fotos).toHaveLength(2);
  });

  it('merge deja un solo padre, conserva referencias y no pierde stock', async () => {
    const ctx = buildTestApp();
    const cookie = await enrol(ctx.app, ctx.store);
    await elevate(ctx.app, cookie);
    const destino = await crearPieza(ctx, cookie, 'MERGE-A', { atributos: { color: 'rojo' } });
    const origen = await crearPieza(ctx, cookie, 'MERGE-B', { atributos: { color: 'azul' } });

    await movimiento(ctx.app, cookie, {
      sku_id: origen.sku_id,
      tipo: 'entrada',
      cantidad: 3,
      client_movimiento_id: 'mov-merge',
    });

    const merge = await request(ctx.app)
      .post(`/api/v1/productos/${destino.producto_id}/merge`)
      .set('Cookie', cookie)
      .send({ fusionar_ids: [origen.producto_id] });
    expect(merge.status).toBe(200);
    expect(merge.body.skus_movidos).toBe(1);
    expect(merge.body.productos_eliminados).toContain(origen.producto_id);

    const detalle = await request(ctx.app)
      .get(`/api/v1/productos/${destino.producto_id}`)
      .set('Cookie', cookie);
    expect(detalle.status).toBe(200);
    expect(detalle.body.skus).toHaveLength(2);

    const movido = detalle.body.skus.find(
      (sku: { id: string }) => sku.id === origen.sku_id,
    );
    expect(movido.producto_id).toBe(destino.producto_id);
    expect(movido.stock).toBe(3);
    expect(ctx.catalog.referenceCount(origen.sku_id)).toBe(2);
    expect(await ctx.inventory.stockOf(origen.sku_id)).toBe(3);
  });

  it('archiva el producto arrastrando variantes y reactiva sin reactivarlas', async () => {
    const ctx = buildTestApp();
    const cookie = await enrol(ctx.app, ctx.store);
    await elevate(ctx.app, cookie);
    const pieza = await crearPieza(ctx, cookie, 'ARCHIVO');

    await movimiento(ctx.app, cookie, {
      sku_id: pieza.sku_id,
      tipo: 'entrada',
      cantidad: 1,
      client_movimiento_id: 'mov-archivo',
    });

    const archivado = await request(ctx.app)
      .post(`/api/v1/productos/${pieza.producto_id}/archivar`)
      .set('Cookie', cookie);
    expect(archivado.status).toBe(200);
    expect(archivado.body.estado_catalogo).toBe('ARCHIVADO');
    expect(archivado.body.skus_archivados).toBe(1);

    const skuArchivado = await ctx.catalog.getSkuDetail(pieza.sku_id);
    expect(skuArchivado?.estado_catalogo).toBe('ARCHIVADO');

    const reactivado = await request(ctx.app)
      .post(`/api/v1/productos/${pieza.producto_id}/reactivar`)
      .set('Cookie', cookie);
    expect(reactivado.status).toBe(200);
    expect(reactivado.body.producto.estado_catalogo).toBe('ACTIVO');

    // Reactivar el padre no reactiva sus variantes.
    const skuSigueArchivado = await ctx.catalog.getSkuDetail(pieza.sku_id);
    expect(skuSigueArchivado?.estado_catalogo).toBe('ARCHIVADO');

    // La variante archivada se reusa promoviéndola, no creando otra con el código.
    const repetido = await request(ctx.app)
      .post(`/api/v1/productos/${pieza.producto_id}/skus`)
      .set('Cookie', cookie)
      .send({
        codigo: 'F5-ARCHIVO',
        atributos: { color: 'otro' },
        precio: 10,
        color_hex: '#334455',
        foto_ids: [await subir(ctx.app, cookie, 'archivo-nuevo-1')],
      });
    expect(repetido.status).toBe(409);
    expect(repetido.body.code).toBe('CONFLICTO');

    const promovido = await request(ctx.app)
      .post(`/api/v1/skus/${pieza.sku_id}/promover`)
      .set('Cookie', cookie);
    expect(promovido.status).toBe(200);
    expect(promovido.body.estado_catalogo).toBe('ACTIVO');
    expect(await ctx.inventory.stockOf(pieza.sku_id)).toBe(1);
  });

  it('archivar una variante avisa el stock y no borra el libro', async () => {
    const ctx = buildTestApp();
    const cookie = await enrol(ctx.app, ctx.store);
    const pieza = await crearPieza(ctx, cookie, 'ARCHSKU');

    await movimiento(ctx.app, cookie, {
      sku_id: pieza.sku_id,
      tipo: 'entrada',
      cantidad: 2,
      client_movimiento_id: 'mov-archsku',
    });

    const response = await request(ctx.app)
      .post(`/api/v1/skus/${pieza.sku_id}/archivar`)
      .set('Cookie', cookie);
    expect(response.status).toBe(200);
    expect(response.body.estado_catalogo).toBe('ARCHIVADO');
    expect(response.body.stock).toBe(2);
    expect(await ctx.inventory.stockOf(pieza.sku_id)).toBe(2);
  });
});
