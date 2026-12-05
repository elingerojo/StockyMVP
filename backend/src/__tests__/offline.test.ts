import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { ExperienceService } from '../experience';
import {
  MAX_INTENTOS_COLA,
  accionBandeja,
  antiguedadTexto,
  backoffMs,
  clasificarFalloCola,
  contarCola,
  debeSincronizarse,
  elegirDescartePorCuota,
  liberaFotoDeBandeja,
  trasFallo,
  type EntradaCola,
} from '@stocky/shared';

function entrada(over: Partial<EntradaCola> & { id: string }): EntradaCola {
  return {
    tipo: 'captura',
    creado_en: '2026-12-05T10:00:00.000Z',
    intentos: 0,
    estado: 'pending',
    proximo_intento_en: null,
    ultimo_error: null,
    ...over,
  };
}

describe('politica de la cola offline (F6)', () => {
  it('sin red y con 5xx reintenta; un 422 de validacion no', () => {
    expect(clasificarFalloCola(0)).toBe('reintentar');
    expect(clasificarFalloCola(500)).toBe('reintentar');
    expect(clasificarFalloCola(503, 'VISION_NO_DISPONIBLE')).toBe('reintentar');
    expect(clasificarFalloCola(429)).toBe('reintentar');
    expect(clasificarFalloCola(422, 'VALIDACION')).toBe('fallo_terminal');
    expect(clasificarFalloCola(422)).toBe('fallo_terminal');
  });

  it('un conflicto o una sesion invalida piden decision humana', () => {
    expect(clasificarFalloCola(409)).toBe('decision_humana');
    expect(clasificarFalloCola(409, 'CONFLICTO')).toBe('decision_humana');
    expect(clasificarFalloCola(401, 'NO_AUTENTICADO')).toBe('decision_humana');
    expect(clasificarFalloCola(403)).toBe('decision_humana');
  });

  it('un 4xx desconocido no se reintenta', () => {
    expect(clasificarFalloCola(404)).toBe('fallo_terminal');
    expect(clasificarFalloCola(400)).toBe('fallo_terminal');
  });

  it('el backoff crece y se acota a 60 segundos', () => {
    expect(backoffMs(0)).toBe(1_000);
    expect(backoffMs(1)).toBe(2_000);
    expect(backoffMs(2)).toBe(4_000);
    expect(backoffMs(10)).toBe(60_000);
  });

  it('un fallo transitorio queda pending con su proximo intento', () => {
    const ahora = new Date('2026-12-05T10:00:00.000Z');
    const transicion = trasFallo(entrada({ id: 'a', intentos: 0 }), 'reintentar', ahora);
    expect(transicion.estado).toBe('pending');
    expect(transicion.intentos).toBe(1);
    expect(transicion.proximo_intento_en).toBe('2026-12-05T10:00:02.000Z');
  });

  it('un fallo terminal queda failed sin proximo intento', () => {
    const transicion = trasFallo(
      entrada({ id: 'a', intentos: 2 }),
      'fallo_terminal',
      new Date(),
    );
    expect(transicion.estado).toBe('failed');
    expect(transicion.proximo_intento_en).toBeNull();
    expect(transicion.intentos).toBe(3);
  });

  it('agotar los intentos vuelve terminal el fallo', () => {
    const transicion = trasFallo(
      entrada({ id: 'a', intentos: MAX_INTENTOS_COLA - 1 }),
      'reintentar',
      new Date(),
    );
    expect(transicion.estado).toBe('failed');
    expect(transicion.resultado).toBe('fallo_terminal');
    expect(transicion.proximo_intento_en).toBeNull();
  });

  it('no sincroniza un failed ni un reintento que aun no vence', () => {
    const ahora = new Date('2026-12-05T10:00:00.000Z');
    expect(debeSincronizarse(entrada({ id: 'a' }), ahora)).toBe(true);
    expect(
      debeSincronizarse(
        entrada({ id: 'b', proximo_intento_en: '2026-12-05T10:00:30.000Z' }),
        ahora,
      ),
    ).toBe(false);
    expect(
      debeSincronizarse(
        entrada({ id: 'c', proximo_intento_en: '2026-12-05T09:00:00.000Z' }),
        ahora,
      ),
    ).toBe(true);
    expect(debeSincronizarse(entrada({ id: 'd', estado: 'failed' }), ahora)).toBe(false);
  });
});

describe('reglas de la Bandeja (F6, D31)', () => {
  it('al llegar al tope la accion principal es enviar o descartar', () => {
    expect(accionBandeja(4, 5)).toBe('agregar');
    expect(accionBandeja(5, 5)).toBe('enviar_o_descartar');
    expect(accionBandeja(6, 5)).toBe('enviar_o_descartar');
  });

  it('OK y OMITIDO liberan la foto; ERROR la conserva', () => {
    expect(liberaFotoDeBandeja('OK')).toBe(true);
    expect(liberaFotoDeBandeja('OMITIDO')).toBe(true);
    expect(liberaFotoDeBandeja('ERROR')).toBe(false);
    expect(liberaFotoDeBandeja('PENDIENTE')).toBe(false);
    expect(liberaFotoDeBandeja('PROCESANDO')).toBe(false);
  });

  it('la cuota retira el pendiente mas antiguo y jamas una foto de Bandeja', () => {
    const entradas: EntradaCola[] = [
      entrada({ id: 'nueva', creado_en: '2026-12-05T10:05:00.000Z' }),
      entrada({ id: 'vieja', creado_en: '2026-12-05T09:00:00.000Z', tipo: 'movimiento' }),
      entrada({ id: 'bandeja', creado_en: '2026-12-05T08:00:00.000Z', tipo: 'bandeja' }),
    ];
    expect(elegirDescartePorCuota(entradas)).toEqual({ id: 'vieja', tipo: 'movimiento' });
    expect(
      elegirDescartePorCuota([
        entrada({ id: 'bandeja', creado_en: '2026-12-05T08:00:00.000Z', tipo: 'bandeja' }),
      ]),
    ).toBeNull();
  });

  it('cuenta pendientes, fallidos y fotos de Bandeja por separado', () => {
    const conteo = contarCola([
      entrada({ id: 'c1' }),
      entrada({ id: 'c2', estado: 'failed' }),
      entrada({ id: 'm1', tipo: 'movimiento' }),
      entrada({ id: 'b1', tipo: 'bandeja', estado_bandeja: 'capturada' }),
      entrada({ id: 'b2', tipo: 'bandeja', estado_bandeja: 'en_lote' }),
    ]);
    expect(conteo).toMatchObject({
      capturas: 2,
      movimientos: 1,
      bandeja: 2,
      fallidos: 1,
      totalPendiente: 2,
    });
  });
});

describe('nivel persistente que habilita la Bandeja (F6)', () => {
  it('lee configuracion.nivel_experiencia al arrancar', async () => {
    const service = new ExperienceService('principiante');
    const db = {
      query: async () => ({ rows: [{ valor: 'intermedio' }] }),
    } as unknown as Pool;

    await service.cargarNivel(db);
    expect(service.getNivel()).toBe('intermedio');
    expect(service.flags()).toEqual({ puede_lote: true, puede_catalogo: true });
  });

  it('sin base o con un valor invalido conserva el default', async () => {
    const sinBase = new ExperienceService('principiante');
    await sinBase.cargarNivel(null);
    expect(sinBase.flags().puede_lote).toBe(false);

    const invalida = new ExperienceService('principiante');
    const db = {
      query: async () => ({ rows: [{ valor: 'avanzadisimo' }] }),
    } as unknown as Pool;
    await invalida.cargarNivel(db);
    expect(invalida.flags().puede_lote).toBe(false);
  });
});

describe('antiguedad visible', () => {
  const ahora = new Date('2026-12-05T12:00:00.000Z');

  it('expresa segundos, minutos, horas y dias', () => {
    expect(antiguedadTexto('2026-12-05T12:00:00.000Z', ahora)).toBe('ahora');
    expect(antiguedadTexto('2026-12-05T11:57:00.000Z', ahora)).toBe('hace 3 min');
    expect(antiguedadTexto('2026-12-05T09:00:00.000Z', ahora)).toBe('hace 3 h');
    expect(antiguedadTexto('2026-12-03T12:00:00.000Z', ahora)).toBe('hace 2 d');
    expect(antiguedadTexto('no-es-fecha', ahora)).toBe('sin fecha');
  });
});
