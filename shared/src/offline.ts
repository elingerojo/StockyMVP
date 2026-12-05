/**
 * Politica pura de la cola offline y de la Bandeja (F6).
 *
 * Todo lo que decide sin tocar IndexedDB ni la red vive aqui, para que el
 * backend lo pruebe con Vitest. El navegador solo guarda y reproduce: el
 * criterio de reintento, el tope de la Bandeja y la liberacion de fotos son
 * funciones deterministas.
 */

import type { LoteItemEstado } from './constants';

/** Los tres tipos persistidos en IndexedDB (00 §4). */
export const COLA_TIPOS = ['captura', 'movimiento', 'bandeja'] as const;
export type ColaTipo = (typeof COLA_TIPOS)[number];

/** Estado de un elemento de la cola: visible mientras no se descarte. */
export const COLA_ESTADOS = ['pending', 'failed'] as const;
export type ColaEstado = (typeof COLA_ESTADOS)[number];

/** La foto de la Bandeja solo tiene dos estados (F6). */
export const BANDEJA_ESTADOS = ['capturada', 'en_lote'] as const;
export type BandejaEstado = (typeof BANDEJA_ESTADOS)[number];

/** Tras este numero de intentos un fallo transitorio pasa a `failed`. */
export const MAX_INTENTOS_COLA = 5;
export const BACKOFF_BASE_MS = 1_000;
export const BACKOFF_MAX_MS = 60_000;

/** Metadatos minimos de una entrada de la cola, sin binarios ni payload. */
export interface EntradaCola {
  id: string;
  tipo: ColaTipo;
  creado_en: string;
  intentos: number;
  estado: ColaEstado;
  proximo_intento_en: string | null;
  ultimo_error: string | null;
  estado_bandeja?: BandejaEstado;
}

/**
 * Que hacer con un fallo de red o del API:
 * - `reintentar`: el mismo `client_*_id` vuelve a intentarse mas tarde.
 * - `fallo_terminal`: no se reintenta y el elemento queda `failed`.
 * - `decision_humana`: no se reintenta solo; se conserva visible para que la
 *   persona decida (conflicto de stock, sesion, etc.).
 */
export type ResultadoReintento = 'reintentar' | 'fallo_terminal' | 'decision_humana';

/**
 * Traduce un fallo del API a la politica de la cola. Los codigos estables de
 * `shared` mandan sobre el status cuando existen; `VALIDACION` es el caso
 * terminal que pide el criterio de F6 (no se reintenta, se marca `failed`).
 */
export function clasificarFalloCola(status: number, code?: string | null): ResultadoReintento {
  if (
    code === 'VALIDACION' ||
    code === 'IMAGEN_INVALIDA' ||
    code === 'IDENTITY_IMMUTABLE' ||
    code === 'FALTANTES_PENDIENTES'
  ) {
    return 'fallo_terminal';
  }

  if (code === 'NO_AUTENTICADO' || code === 'CREDENCIAL_INVALIDA') {
    return 'decision_humana';
  }

  // Sin red: el unico fallo que no dice nada del contenido.
  if (status === 0) return 'reintentar';

  // La persona decide: conflicto de stock, catalogo o permisos.
  if (status === 401 || status === 403 || status === 409) return 'decision_humana';

  // El servidor rechazo los datos: reintentar daria el mismo rechazo.
  if (status === 422) return 'fallo_terminal';

  if (status === 429 || status >= 500) return 'reintentar';

  // Cualquier otro 4xx es terminal por defecto: no se martilla el API.
  return 'fallo_terminal';
}

/** Backoff simple y acotado: 1s, 2s, 4s... hasta 60s. */
export function backoffMs(intentos: number): number {
  const normalizado = Math.max(0, Math.trunc(intentos));
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** normalizado);
}

export interface TransicionCola {
  estado: ColaEstado;
  intentos: number;
  proximo_intento_en: string | null;
  /** El resultado efectivo: un reintento agotado se vuelve terminal. */
  resultado: ResultadoReintento;
}

/**
 * Estado siguiente de una entrada tras un fallo. No toca la red: solo aplica
 * la politica, de modo que la cola nunca depende de un estado en memoria.
 */
export function trasFallo(
  entrada: Pick<EntradaCola, 'intentos'>,
  resultado: ResultadoReintento,
  ahora: Date,
): TransicionCola {
  const intentos = entrada.intentos + 1;

  if (resultado === 'reintentar') {
    if (intentos >= MAX_INTENTOS_COLA) {
      return {
        estado: 'failed',
        intentos,
        proximo_intento_en: null,
        resultado: 'fallo_terminal',
      };
    }
    return {
      estado: 'pending',
      intentos,
      proximo_intento_en: new Date(ahora.getTime() + backoffMs(intentos)).toISOString(),
      resultado,
    };
  }

  return { estado: 'failed', intentos, proximo_intento_en: null, resultado };
}

/** Un elemento `failed` ya no se sincroniza solo; solo se descarta a mano. */
export function debeSincronizarse(entrada: EntradaCola, ahora: Date): boolean {
  if (entrada.estado !== 'pending') return false;
  if (!entrada.proximo_intento_en) return true;
  const proximo = Date.parse(entrada.proximo_intento_en);
  return Number.isNaN(proximo) || proximo <= ahora.getTime();
}

// ---------------------------------------------------------------------------
// Bandeja (D31): tope, accion principal y liberacion por item
// ---------------------------------------------------------------------------

export type AccionBandeja = 'agregar' | 'enviar_o_descartar';

/** Al llegar al tope la accion principal pasa a ser enviar. */
export function accionBandeja(cantidad: number, tope: number): AccionBandeja {
  return cantidad >= tope ? 'enviar_o_descartar' : 'agregar';
}

export function puedeAgregarABandeja(cantidad: number, tope: number): boolean {
  return cantidad < tope;
}

export function restantesBandeja(cantidad: number, tope: number): number {
  return Math.max(0, tope - cantidad);
}

/**
 * D31: `OK` y `OMITIDO` liberan la foto; `ERROR` la conserva para reintentar.
 * `PENDIENTE` y `PROCESANDO` todavia no deciden.
 */
export function liberaFotoDeBandeja(estado: LoteItemEstado): boolean {
  return estado === 'OK' || estado === 'OMITIDO';
}

// ---------------------------------------------------------------------------
// Cuota local: la Bandeja nunca se vacia sola
// ---------------------------------------------------------------------------

export interface DescarteCuota {
  id: string;
  tipo: ColaTipo;
}

/**
 * Con la cuota del navegador llena se descarta el elemento mas antiguo que no
 * sea de la Bandeja. La Bandeja solo se libera por accion explicita del
 * operador (D31), asi que jamas entra en este descarte automatico.
 */
export function elegirDescartePorCuota(entradas: readonly EntradaCola[]): DescarteCuota | null {
  const candidatos = entradas
    .filter((entrada) => entrada.tipo !== 'bandeja')
    .slice()
    .sort((a, b) => a.creado_en.localeCompare(b.creado_en));
  const primero = candidatos[0];
  return primero ? { id: primero.id, tipo: primero.tipo } : null;
}

export interface ConteoCola {
  capturas: number;
  movimientos: number;
  bandeja: number;
  fallidos: number;
  totalPendiente: number;
}

export function contarCola(entradas: readonly EntradaCola[]): ConteoCola {
  const conteo: ConteoCola = {
    capturas: 0,
    movimientos: 0,
    bandeja: 0,
    fallidos: 0,
    totalPendiente: 0,
  };
  for (const entrada of entradas) {
    if (entrada.tipo === 'bandeja') conteo.bandeja += 1;
    else if (entrada.tipo === 'captura') conteo.capturas += 1;
    else conteo.movimientos += 1;

    if (entrada.estado === 'failed') conteo.fallidos += 1;
    else if (entrada.tipo !== 'bandeja') conteo.totalPendiente += 1;
  }
  return conteo;
}

/** Antiguedad legible de una foto o de un pendiente (00 §1.3 y §1.4). */
export function antiguedadTexto(creadoEn: string, ahora: Date = new Date()): string {
  const creado = Date.parse(creadoEn);
  if (Number.isNaN(creado)) return 'sin fecha';

  const segundos = Math.max(0, Math.floor((ahora.getTime() - creado) / 1000));
  if (segundos < 60) return 'ahora';
  const minutos = Math.floor(segundos / 60);
  if (minutos < 60) return `hace ${minutos} min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return `hace ${horas} h`;
  const dias = Math.floor(horas / 24);
  return `hace ${dias} d`;
}
