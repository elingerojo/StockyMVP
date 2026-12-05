import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import { LoteRunner } from '../lotes/runner';
import { procesarItemLote } from '../lotes/processor';
import type { LoteProgresoEvento } from '@stocky/shared';
import { buildTestApp, enrol, type TestContext } from './helpers';

/**
 * F6.5 — lotes, worker y SSE.
 *
 * Cubre los criterios de `plans/02-fases.md` §F6.5 contra la cola en memoria,
 * que replica la maquina de estados de `lote_items` y ejecuta el mismo
 * procesador del worker real.
 */

function runner(ctx: TestContext, maxIntentos = 3): LoteRunner {
  return new LoteRunner(ctx.deps, {
    concurrency: 1,
    leaseSegundos: 120,
    maxIntentos,
    pollMs: 5,
  });
}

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

async function crearPiezaActiva(
  ctx: TestContext,
  cookie: string,
  suffix: string,
): Promise<{ producto_id: string; sku_id: string }> {
  const uno = await subir(ctx.app, cookie, `f65-${suffix}-1`);
  const dos = await subir(ctx.app, cookie, `f65-${suffix}-2`);
  const response = await request(ctx.app)
    .post('/api/v1/productos')
    .set('Cookie', cookie)
    .send({
      nombre: `Pieza ${suffix}`,
      categoria_nombre: 'Decoracion',
      foto_ids: [uno, dos],
      ubicacion_nombres: ['Bodega F65'],
      sku: {
        codigo: `F65-${suffix}`,
        atributos: { color: suffix.toLowerCase() },
        precio: 100,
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
  };
}

async function crearBorrador(ctx: TestContext, cookie: string): Promise<string> {
  const uno = await subir(ctx.app, cookie, 'f65-borrador');
  const response = await request(ctx.app)
    .post('/api/v1/productos')
    .set('Cookie', cookie)
    .send({
      nombre: 'Pieza incompleta F65',
      categoria_nombre: 'Decoracion',
      foto_ids: [uno],
      sku: { atributos: { color: 'gris' } },
    });
  expect(response.status).toBe(201);
  expect(response.body.estado_catalogo).toBe('BORRADOR');
  return response.body.sku_id as string;
}

function crearLote(
  ctx: TestContext,
  cookie: string,
  body: Record<string, unknown>,
) {
  return request(ctx.app).post('/api/v1/lotes').set('Cookie', cookie).send(body);
}

async function sesionIntermedia(ctx: TestContext): Promise<string> {
  const cookie = await enrol(ctx.app, ctx.store);
  ctx.experience.setNivel('intermedio');
  return cookie;
}

describe('lotes de capturas (F6.5)', () => {
  it('cinco fotos producen un 202 y cinco capturas sin movimientos', async () => {
    const ctx = buildTestApp();
    const cookie = await sesionIntermedia(ctx);
    const pieza = await crearPiezaActiva(ctx, cookie, 'CAPS');

    const fotos: string[] = [];
    for (let i = 0; i < 5; i += 1) fotos.push(await subir(ctx.app, cookie, `rafaga-${i}`));

    const respuesta = await crearLote(ctx, cookie, {
      tipo: 'capturas',
      client_lote_id: 'lote-capturas-5',
      items: fotos.map((foto_id) => ({ client_item_id: randomUUID(), payload: { foto_id } })),
    });
    expect(respuesta.status).toBe(202);
    expect(respuesta.body.total).toBe(5);
    expect(respuesta.body.estado).toBe('PENDIENTE');

    const items = await request(ctx.app)
      .get(`/api/v1/lotes/${respuesta.body.lote_id}/items`)
      .set('Cookie', cookie);
    expect(items.body.items).toHaveLength(5);

    const procesados = await runner(ctx).procesarPendientes();
    expect(procesados).toBe(5);

    const lote = await request(ctx.app)
      .get(`/api/v1/lotes/${respuesta.body.lote_id}`)
      .set('Cookie', cookie);
    expect(lote.body.lote.estado).toBe('COMPLETADO');
    expect(lote.body.lote.exitosos).toBe(5);
    expect(lote.body.lote.fallidos).toBe(0);

    // I20: un lote de capturas no escribe movimientos ni cambia stock.
    expect(await ctx.inventory.stockOf(pieza.sku_id)).toBe(0);
    const capturas = await ctx.captures.list(100);
    expect(capturas).toHaveLength(5);
  });

  it('reenviar el client_lote_id devuelve el original y no fusiona contenido', async () => {
    const ctx = buildTestApp();
    const cookie = await sesionIntermedia(ctx);
    const foto = await subir(ctx.app, cookie, 'idem');

    const primero = await crearLote(ctx, cookie, {
      tipo: 'capturas',
      client_lote_id: 'lote-idempotente',
      items: [{ client_item_id: 'i-1', payload: { foto_id: foto } }],
    });
    expect(primero.status).toBe(202);

    const segundo = await crearLote(ctx, cookie, {
      tipo: 'capturas',
      client_lote_id: 'lote-idempotente',
      items: [
        { client_item_id: 'i-1', payload: { foto_id: foto } },
        { client_item_id: 'i-2', payload: { foto_id: foto } },
      ],
    });
    expect(segundo.status).toBe(202);
    expect(segundo.body.lote_id).toBe(primero.body.lote_id);
    expect(segundo.body.total).toBe(1);

    const items = await request(ctx.app)
      .get(`/api/v1/lotes/${primero.body.lote_id}/items`)
      .set('Cookie', cookie);
    expect(items.body.items).toHaveLength(1);
    expect(await ctx.lotes.list(10)).toHaveLength(1);
  });

  it('el progreso llega por el bus de eventos y GET /lotes/:id lo respalda', async () => {
    const ctx = buildTestApp();
    const cookie = await sesionIntermedia(ctx);
    const foto = await subir(ctx.app, cookie, 'sse');

    const creado = await crearLote(ctx, cookie, {
      tipo: 'capturas',
      client_lote_id: 'lote-sse',
      items: [{ client_item_id: 'sse-1', payload: { foto_id: foto } }],
    });
    const loteId = creado.body.lote_id as string;

    const eventos: LoteProgresoEvento[] = [];
    const unsubscribe = await ctx.loteEvents.subscribe(loteId, (evento) => eventos.push(evento));
    await runner(ctx).procesarPendientes();
    unsubscribe();

    expect(eventos.some((evento) => evento.procesados === 1)).toBe(true);
    expect(eventos.at(-1)?.estado).toBe('COMPLETADO');

    const respaldo = await request(ctx.app)
      .get(`/api/v1/lotes/${loteId}`)
      .set('Cookie', cookie);
    expect(respaldo.body.lote.estado).toBe('COMPLETADO');
  });

  it('repetir el client_item_id de una captura termina OMITIDO, nunca ERROR', async () => {
    const ctx = buildTestApp();
    const cookie = await sesionIntermedia(ctx);
    const foto = await subir(ctx.app, cookie, 'replay-item');

    const creado = await crearLote(ctx, cookie, {
      tipo: 'capturas',
      client_lote_id: 'lote-replay-item',
      items: [{ client_item_id: 'replay-1', payload: { foto_id: foto } }],
    });
    const lote = await ctx.lotes.get(creado.body.lote_id as string);
    const items = await ctx.lotes.items(creado.body.lote_id as string);
    if (!lote || !items[0]) throw new Error('lote no creado');

    const primero = await procesarItemLote(ctx.deps, lote, items[0], 'test');
    expect(primero.estado).toBe('OK');

    const segundo = await procesarItemLote(ctx.deps, lote, items[0], 'test');
    expect(segundo.estado).toBe('OMITIDO');
  });

  it('un nivel principiante no puede encolar lotes', async () => {
    const ctx = buildTestApp();
    const cookie = await enrol(ctx.app, ctx.store);
    const respuesta = await crearLote(ctx, cookie, {
      tipo: 'capturas',
      client_lote_id: 'lote-sin-nivel',
      items: [{ client_item_id: 'n-1', payload: { foto_id: randomUUID() } }],
    });
    expect(respuesta.status).toBe(403);
    expect(respuesta.body.code).toBe('NIVEL_INSUFICIENTE');
    expect(await ctx.lotes.findByClientId('lote-sin-nivel')).toBeNull();
  });
});

describe('guardas al encolar (F6.5)', () => {
  it('un lote mayor a LOTE_MAX_ITEMS responde 422 sin crear filas', async () => {
    const ctx = buildTestApp();
    const cookie = await sesionIntermedia(ctx);
    const items = Array.from({ length: 6 }, () => ({
      client_item_id: randomUUID(),
      payload: { foto_id: randomUUID() },
    }));
    const respuesta = await crearLote(ctx, cookie, {
      tipo: 'capturas',
      client_lote_id: 'lote-demasiado-grande',
      items,
    });
    expect(respuesta.status).toBe(422);
    expect(respuesta.body.code).toBe('LOTE_DEMASIADO_GRANDE');
    expect(await ctx.lotes.findByClientId('lote-demasiado-grande')).toBeNull();
  });

  it('una operacion fuera de D13 responde 403 y no crea items', async () => {
    const ctx = buildTestApp();
    const cookie = await sesionIntermedia(ctx);
    const respuesta = await crearLote(ctx, cookie, {
      tipo: 'efectos',
      client_lote_id: 'lote-operacion-prohibida',
      confirmado_en: new Date().toISOString(),
      items: [{ client_item_id: 'x-1', payload: { operacion: 'merge', producto_id: randomUUID() } }],
    });
    expect(respuesta.status).toBe(403);
    expect(respuesta.body.code).toBe('OPERACION_NO_PERMITIDA');
    expect(await ctx.lotes.findByClientId('lote-operacion-prohibida')).toBeNull();
  });

  it('efectos sin confirmado_en responde 422 LOTE_NO_CONFIRMADO', async () => {
    const ctx = buildTestApp();
    const cookie = await sesionIntermedia(ctx);
    const respuesta = await crearLote(ctx, cookie, {
      tipo: 'efectos',
      client_lote_id: 'lote-sin-confirmar',
      items: [
        {
          client_item_id: 'y-1',
          payload: { operacion: 'promover', sku_id: randomUUID() },
        },
      ],
    });
    expect(respuesta.status).toBe(422);
    expect(respuesta.body.code).toBe('LOTE_NO_CONFIRMADO');
  });
});

describe('lotes de efectos (F6.5)', () => {
  it('un item en BORRADOR deja el lote PARCIAL y los demas aplicados', async () => {
    const ctx = buildTestApp();
    const cookie = await sesionIntermedia(ctx);
    const activo = await crearPiezaActiva(ctx, cookie, 'EFECTOS');
    const borrador = await crearBorrador(ctx, cookie);

    const respuesta = await crearLote(ctx, cookie, {
      tipo: 'efectos',
      client_lote_id: 'lote-efectos-mixto',
      confirmado_en: new Date().toISOString(),
      items: [
        {
          client_item_id: 'mov-ok',
          payload: {
            operacion: 'movimiento',
            sku_id: activo.sku_id,
            tipo: 'entrada',
            cantidad: 2,
            client_movimiento_id: 'mov-lote-ok',
          },
        },
        {
          client_item_id: 'mov-borrador',
          payload: {
            operacion: 'movimiento',
            sku_id: borrador,
            tipo: 'entrada',
            cantidad: 1,
            client_movimiento_id: 'mov-lote-borrador',
          },
        },
      ],
    });
    expect(respuesta.status).toBe(202);

    await runner(ctx).procesarPendientes();

    const lote = await request(ctx.app)
      .get(`/api/v1/lotes/${respuesta.body.lote_id}`)
      .set('Cookie', cookie);
    expect(lote.body.lote.estado).toBe('PARCIAL');
    expect(lote.body.lote.exitosos).toBe(1);
    expect(lote.body.lote.fallidos).toBe(1);
    expect(await ctx.inventory.stockOf(activo.sku_id)).toBe(2);

    const items = await request(ctx.app)
      .get(`/api/v1/lotes/${respuesta.body.lote_id}/items`)
      .set('Cookie', cookie);
    const fallido = items.body.items.find(
      (item: { client_item_id: string }) => item.client_item_id === 'mov-borrador',
    );
    expect(fallido.estado).toBe('ERROR');
    expect(fallido.error_code).toBe('SKU_NO_ACTIVO');

    // Terminal: reintentar no lo devuelve a la cola aunque queden intentos.
    const reintento = await request(ctx.app)
      .post(`/api/v1/lotes/${respuesta.body.lote_id}/reintentar`)
      .set('Cookie', cookie);
    expect(reintento.status).toBe(200);
    expect(reintento.body.reintentados).toBe(0);
  });

  it('STOCK_INSUFICIENTE es terminal y no se reintenta', async () => {
    const ctx = buildTestApp();
    const cookie = await sesionIntermedia(ctx);
    const pieza = await crearPiezaActiva(ctx, cookie, 'SINSTOCK');

    const respuesta = await crearLote(ctx, cookie, {
      tipo: 'efectos',
      client_lote_id: 'lote-sin-stock',
      confirmado_en: new Date().toISOString(),
      items: [
        {
          client_item_id: 'venta-1',
          payload: {
            operacion: 'movimiento',
            sku_id: pieza.sku_id,
            tipo: 'venta',
            cantidad: 1,
            client_movimiento_id: 'mov-lote-venta',
          },
        },
      ],
    });
    expect(respuesta.status).toBe(202);

    await runner(ctx, 5).procesarPendientes();
    await runner(ctx, 5).procesarPendientes();

    const items = await request(ctx.app)
      .get(`/api/v1/lotes/${respuesta.body.lote_id}/items`)
      .set('Cookie', cookie);
    expect(items.body.items[0].estado).toBe('ERROR');
    expect(items.body.items[0].error_code).toBe('STOCK_INSUFICIENTE');
    expect(items.body.items[0].intentos).toBe(1);
    expect(await ctx.inventory.stockOf(pieza.sku_id)).toBe(0);
  });

  it('cancelar omite lo pendiente y deja CANCELADO', async () => {
    const ctx = buildTestApp();
    const cookie = await sesionIntermedia(ctx);
    const foto = await subir(ctx.app, cookie, 'cancelar');

    const creado = await crearLote(ctx, cookie, {
      tipo: 'capturas',
      client_lote_id: 'lote-cancelar',
      items: [{ client_item_id: 'c-1', payload: { foto_id: foto } }],
    });
    const cancelado = await request(ctx.app)
      .post(`/api/v1/lotes/${creado.body.lote_id}/cancelar`)
      .set('Cookie', cookie);
    expect(cancelado.status).toBe(200);
    expect(cancelado.body.lote.estado).toBe('CANCELADO');
    expect(cancelado.body.omitidos).toBe(1);

    expect(await runner(ctx).procesarPendientes()).toBe(0);
  });

  it('feedback deja el pendiente de triage sin crear identidad', async () => {
    const ctx = buildTestApp();
    const cookie = await sesionIntermedia(ctx);
    const foto = await subir(ctx.app, cookie, 'feedback-lote');

    const capturas = await crearLote(ctx, cookie, {
      tipo: 'capturas',
      client_lote_id: 'lote-feedback-origen',
      items: [{ client_item_id: 'captura-fb', payload: { foto_id: foto } }],
    });
    await runner(ctx).procesarPendientes();
    const itemsCaptura = await ctx.lotes.items(capturas.body.lote_id as string);
    const resultado = itemsCaptura[0]?.resultado as { captura_id?: string } | null;
    const capturaId = resultado?.captura_id;
    if (!capturaId) throw new Error('captura no creada');

    const efectos = await crearLote(ctx, cookie, {
      tipo: 'efectos',
      client_lote_id: 'lote-feedback-efecto',
      confirmado_en: new Date().toISOString(),
      lote_origen_id: capturas.body.lote_id,
      items: [
        {
          client_item_id: 'fb-1',
          payload: { operacion: 'feedback', captura_id: capturaId, resultado: 'derivado' },
        },
      ],
    });
    expect(efectos.status).toBe(202);
    await runner(ctx).procesarPendientes();

    const pendientes = await ctx.captures.listPendientes();
    expect(pendientes.map((pendiente) => pendiente.id)).toContain(capturaId);
  });

  it('alta_rapida crea un BORRADOR y no un ACTIVO', async () => {
    const ctx = buildTestApp();
    const cookie = await sesionIntermedia(ctx);
    const foto = await subir(ctx.app, cookie, 'alta-rapida-lote');

    const efectos = await crearLote(ctx, cookie, {
      tipo: 'efectos',
      client_lote_id: 'lote-alta-rapida',
      confirmado_en: new Date().toISOString(),
      items: [
        {
          client_item_id: 'alta-1',
          payload: {
            operacion: 'alta_rapida',
            nombre: 'Caja rápida',
            categoria_nombre: 'Decoracion',
            foto_ids: [foto],
            sku: { atributos: { color: 'blanco' } },
          },
        },
      ],
    });
    expect(efectos.status).toBe(202);
    await runner(ctx).procesarPendientes();

    const items = await request(ctx.app)
      .get(`/api/v1/lotes/${efectos.body.lote_id}/items`)
      .set('Cookie', cookie);
    expect(items.body.items[0].estado).toBe('OK');
    expect(items.body.items[0].resultado.estado_catalogo).toBe('BORRADOR');
    expect(items.body.items[0].resultado.faltantes.length).toBeGreaterThan(0);
  });

  it('un item reclamado sin lease vencido vuelve a PENDIENTE con intentos + 1', async () => {
    const ctx = buildTestApp();
    const cookie = await sesionIntermedia(ctx);
    const foto = await subir(ctx.app, cookie, 'lease');

    const creado = await crearLote(ctx, cookie, {
      tipo: 'capturas',
      client_lote_id: 'lote-lease',
      items: [{ client_item_id: 'l-1', payload: { foto_id: foto } }],
    });
    const loteId = creado.body.lote_id as string;

    const job = await ctx.lotes.claimNext(120);
    expect(job?.item.estado).toBe('PROCESANDO');
    expect(job?.item.intentos).toBe(1);

    const liberados = await ctx.lotes.releaseExpiredLeases(0);
    expect(liberados).toBe(1);
    const items = await ctx.lotes.items(loteId);
    const item = items[0];
    if (!item) throw new Error('item no encontrado');
    expect(item.estado).toBe('PENDIENTE');
    expect(item.intentos).toBe(2);
  });
});
