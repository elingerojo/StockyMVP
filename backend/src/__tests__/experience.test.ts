import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { autoguardadoNecesitaFotos } from '@stocky/shared';
import { PHOTO, buildTestApp, elevate, enrol } from './helpers';

const SKU_INEXISTENTE = '00000000-0000-4000-8000-000000000000';
const PRODUCTO_INEXISTENTE = '00000000-0000-4000-8000-000000000001';

describe('F8 — niveles de experiencia', () => {
  it('GET /experience exige sesión y arranca en principiante', async () => {
    const { app, store } = buildTestApp();
    expect((await request(app).get('/api/v1/experience')).status).toBe(401);

    const cookie = await enrol(app, store);
    const respuesta = await request(app).get('/api/v1/experience').set('Cookie', cookie);
    expect(respuesta.status).toBe(200);
    expect(respuesta.body.nivel.persistente).toBe('principiante');
    expect(respuesta.body.nivel.efectivo).toBe('principiante');
    expect(respuesta.body.flags).toEqual({ puede_lote: false, puede_catalogo: true });
    expect(respuesta.body.promocion).toEqual({
      altas: 5,
      capturas: 20,
      consultas: 20,
      amplitud: 1,
    });
  });

  it('solo la sesión elevada cambia el nivel persistente y deja historial', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store);

    const sinElevacion = await request(app)
      .put('/api/v1/experience')
      .set('Cookie', cookie)
      .send({ nivel: 'intermedio' });
    expect(sinElevacion.status).toBe(403);
    expect(sinElevacion.body.code).toBe('ELEVACION_REQUERIDA');

    await elevate(app, cookie);
    const elevada = await request(app)
      .put('/api/v1/experience')
      .set('Cookie', cookie)
      .send({ nivel: 'intermedio' });
    expect(elevada.status).toBe(200);
    expect(elevada.body.nivel.persistente).toBe('intermedio');
    expect(elevada.body.flags.puede_lote).toBe(true);

    const historial = await request(app)
      .get('/api/v1/experience/history')
      .set('Cookie', cookie);
    expect(historial.status).toBe(200);
    expect(historial.body.historial[0]).toMatchObject({
      nivel_anterior: 'principiante',
      nivel_nuevo: 'intermedio',
      origen: 'selector_autorizado',
      rol: 'administracion',
    });
  });

  it('el preset por x-session-id no cambia el nivel persistente y expira al salir', async () => {
    const { app, store, experience } = buildTestApp();
    const cookie = await enrol(app, store);

    const preset = await request(app)
      .put('/api/v1/experience/preset')
      .set('Cookie', cookie)
      .set('x-session-id', 's1')
      .send({ nivel: 'intermedio' });
    expect(preset.status).toBe(200);
    expect(preset.body.preset).toBe('intermedio');
    expect(preset.body.flags.puede_lote).toBe(true);

    const conPreset = await request(app)
      .get('/api/v1/experience')
      .set('Cookie', cookie)
      .set('x-session-id', 's1');
    expect(conPreset.body.nivel.efectivo).toBe('intermedio');
    expect(conPreset.body.nivel.persistente).toBe('principiante');

    const otraSesion = await request(app)
      .get('/api/v1/experience')
      .set('Cookie', cookie)
      .set('x-session-id', 's2');
    expect(otraSesion.body.nivel.efectivo).toBe('principiante');

    await request(app)
      .post('/api/v1/auth/salir')
      .set('Cookie', cookie)
      .set('x-session-id', 's1');
    expect(experience.presetDe('s1')).toBeNull();
    expect(experience.getNivel()).toBe('principiante');
  });

  it('P1 promueve a intermedio con origen p1_automatico', async () => {
    const { app, store, experience } = buildTestApp();
    const cookie = await enrol(app, store);

    const respuesta = await request(app)
      .post('/api/v1/experience/activity')
      .set('Cookie', cookie)
      .send({ altas: 5, capturas: 20, consultas: 20 });
    expect(respuesta.status).toBe(200);
    expect(respuesta.body.promovido).toBe(true);
    expect(respuesta.body.nivel.persistente).toBe('intermedio');
    expect(respuesta.body.actividad).toMatchObject({
      altas: 5,
      capturas: 20,
      consultas: 20,
    });

    const historial = await experience.historial(5);
    expect(historial[0]).toMatchObject({
      nivel_anterior: 'principiante',
      nivel_nuevo: 'intermedio',
      origen: 'p1_automatico',
      rol: 'sistema',
    });
  });

  it('bajar de nivel bloquea lotes con NIVEL_INSUFICIENTE y subir los habilita', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store);
    await elevate(app, cookie);

    // P1 ya cumplido: la promoción automática dispara al cruzar el umbral.
    await request(app)
      .post('/api/v1/experience/activity')
      .set('Cookie', cookie)
      .send({ altas: 5, capturas: 20, consultas: 20 });
    await request(app)
      .put('/api/v1/experience')
      .set('Cookie', cookie)
      .send({ nivel: 'principiante' })
      .expect(200);

    // Un descenso deliberado no se revierte solo con más actividad.
    const extra = await request(app)
      .post('/api/v1/experience/activity')
      .set('Cookie', cookie)
      .send({ capturas: 1 });
    expect(extra.body.promovido).toBe(false);
    expect(extra.body.nivel.persistente).toBe('principiante');

    const bloqueado = await request(app)
      .post('/api/v1/lotes')
      .set('Cookie', cookie)
      .send({
        tipo: 'capturas',
        client_lote_id: 'lote-bloqueado',
        items: [{ client_item_id: 'i1', payload: { foto_id: SKU_INEXISTENTE } }],
      });
    expect(bloqueado.status).toBe(403);
    expect(bloqueado.body.code).toBe('NIVEL_INSUFICIENTE');

    await request(app)
      .put('/api/v1/experience')
      .set('Cookie', cookie)
      .send({ nivel: 'intermedio' })
      .expect(200);

    const habilitado = await request(app)
      .post('/api/v1/lotes')
      .set('Cookie', cookie)
      .send({
        tipo: 'capturas',
        client_lote_id: 'lote-habilitado',
        items: [{ client_item_id: 'i1', payload: { foto_id: SKU_INEXISTENTE } }],
      });
    expect(habilitado.body.code).not.toBe('NIVEL_INSUFICIENTE');
  });

  it('promover un borrador va con sesión de dispositivo; merge exige elevación', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store);

    const promover = await request(app)
      .post(`/api/v1/skus/${SKU_INEXISTENTE}/promover`)
      .set('Cookie', cookie)
      .send({});
    expect(promover.status).not.toBe(403);

    const merge = await request(app)
      .post(`/api/v1/productos/${PRODUCTO_INEXISTENTE}/merge`)
      .set('Cookie', cookie)
      .send({ fusionar_ids: [PRODUCTO_INEXISTENTE] });
    expect(merge.status).toBe(403);
    expect(merge.body.code).toBe('ELEVACION_REQUERIDA');
  });
});

describe('F8 — borradores de catálogo', () => {
  it('completa un BORRADOR con sesión de dispositivo y exige elevación en ACTIVO', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store);

    const subir = async (nombre: string): Promise<string> => {
      const response = await request(app)
        .post('/api/v1/fotos')
        .set('Cookie', cookie)
        .attach('photo', PHOTO, { filename: nombre, contentType: 'image/png' });
      expect(response.status).toBe(201);
      return response.body.foto_id as string;
    };

    const alta = await request(app)
      .post('/api/v1/productos')
      .set('Cookie', cookie)
      .send({
        nombre: 'Borrador F8',
        foto_ids: [await subir('f8-1.png')],
        sku: { codigo: 'F8-B', precio: 10, color_hex: '#112233', atributos: {} },
      });
    expect(alta.status).toBe(201);
    expect(alta.body.estado_catalogo).toBe('BORRADOR');
    expect(alta.body.faltantes).toEqual(['fotos']);

    // Completar el borrador no exige elevación: es trabajo del operador.
    const completar = await request(app)
      .patch(`/api/v1/skus/${alta.body.sku_id}`)
      .set('Cookie', cookie)
      .send({ foto_ids: [await subir('f8-2.png')] });
    expect(completar.status).toBe(200);
    expect(completar.body.faltantes).toEqual([]);

    // Promover tampoco: la única vía a ACTIVO va con sesión de dispositivo.
    const promover = await request(app)
      .post(`/api/v1/skus/${alta.body.sku_id}/promover`)
      .set('Cookie', cookie)
      .send({});
    expect(promover.status).toBe(200);
    expect(promover.body.estado_catalogo).toBe('ACTIVO');

    // Editar un ACTIVO sí es edición de catálogo: exige elevación.
    const sinElevacion = await request(app)
      .patch(`/api/v1/skus/${alta.body.sku_id}`)
      .set('Cookie', cookie)
      .send({ precio: 20 });
    expect(sinElevacion.status).toBe(403);
    expect(sinElevacion.body.code).toBe('ELEVACION_REQUERIDA');

    await elevate(app, cookie);
    const elevada = await request(app)
      .patch(`/api/v1/skus/${alta.body.sku_id}`)
      .set('Cookie', cookie)
      .send({ precio: 20 });
    expect(elevada.status).toBe(200);
  });
});

describe('F8 — autoguardado del formulario de alta', () => {
  it('guarda, lista, actualiza y borra el formulario en curso', async () => {
    const { app, store } = buildTestApp();
    const cookie = await enrol(app, store);

    expect((await request(app).get('/api/v1/autoguardados')).status).toBe(401);

    const creado = await request(app)
      .post('/api/v1/autoguardados')
      .set('Cookie', cookie)
      .send({ payload: { nombre: 'Candelabro' }, foto_ids: [SKU_INEXISTENTE] });
    expect(creado.status).toBe(201);
    expect(creado.body.autoguardado.estado).toBe('abierto');
    expect(creado.body.autoguardado.foto_ids).toEqual([SKU_INEXISTENTE]);
    const id = creado.body.autoguardado.id as string;

    const lista = await request(app).get('/api/v1/autoguardados').set('Cookie', cookie);
    expect(lista.status).toBe(200);
    expect(lista.body.autoguardados).toHaveLength(1);

    const actualizado = await request(app)
      .patch(`/api/v1/autoguardados/${id}`)
      .set('Cookie', cookie)
      .send({ payload: { nombre: 'Candelabro dorado' }, estado: 'aplicado' });
    expect(actualizado.status).toBe(200);
    expect(actualizado.body.autoguardado.payload.nombre).toBe('Candelabro dorado');
    expect(actualizado.body.autoguardado.estado).toBe('aplicado');

    const borrado = await request(app)
      .delete(`/api/v1/autoguardados/${id}`)
      .set('Cookie', cookie);
    expect(borrado.status).toBe(200);

    const vacia = await request(app).get('/api/v1/autoguardados').set('Cookie', cookie);
    expect(vacia.body.autoguardados).toHaveLength(0);
  });

  it('descarta al leer un foto_id que ya no existe (D1)', async () => {
    const { app, store, autoguardado } = buildTestApp();
    const cookie = await enrol(app, store);

    const subida = await request(app)
      .post('/api/v1/fotos')
      .set('Cookie', cookie)
      .attach('photo', PHOTO, { filename: 'pieza.png', contentType: 'image/png' });
    expect(subida.status).toBe(201);
    const fotoId = subida.body.foto_id as string;

    const creado = await request(app)
      .post('/api/v1/autoguardados')
      .set('Cookie', cookie)
      .send({ payload: { nombre: 'Base' }, foto_ids: [fotoId, SKU_INEXISTENTE] });
    expect(creado.status).toBe(201);
    // La escritura guarda lo que el formulario tenía: no se filtra al guardar.
    expect(creado.body.autoguardado.foto_ids).toEqual([fotoId, SKU_INEXISTENTE]);

    const lista = await request(app).get('/api/v1/autoguardados').set('Cookie', cookie);
    expect(lista.status).toBe(200);
    const [abierto] = lista.body.autoguardados;
    expect(abierto.foto_ids).toEqual([fotoId]);
    expect(
      autoguardadoNecesitaFotos([fotoId, SKU_INEXISTENTE], new Set([fotoId])),
    ).toBe(true);

    // El filtro es de lectura: la fila conserva los ids originales.
    const filas = await autoguardado.list(20);
    expect(filas[0]?.foto_ids).toEqual([fotoId, SKU_INEXISTENTE]);
  });
});
