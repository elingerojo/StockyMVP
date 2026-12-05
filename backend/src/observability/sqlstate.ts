import type { ApiErrorCode } from '@stocky/shared';
import { apiError, type ApiError } from '../errors';

/**
 * F9 — traducción de SQLSTATE a respuestas estables.
 *
 * Sin ORM, los errores de Postgres llegan crudos. Este mapa es la única puerta
 * que convierte una restricción en un `code` de la API; lo que no está aquí se
 * trata como error interno y nunca se filtra el texto de la base al cliente.
 */
export interface SqlStateMapping {
  code: ApiErrorCode;
  message: string;
}

export const SQLSTATE_MAP: Readonly<Record<string, SqlStateMapping>> = {
  // Restricciones de integridad.
  '23505': { code: 'CONFLICTO', message: 'el registro ya existe' },
  '23503': { code: 'REFERENCIA_INEXISTENTE', message: 'la referencia no existe' },
  '23502': { code: 'VALIDACION', message: 'falta un campo obligatorio' },
  '23514': { code: 'VALIDACION', message: 'el valor no cumple una restricción' },
  // Valores con forma inválida.
  '22P02': { code: 'VALIDACION', message: 'formato de dato inválido' },
  '22001': { code: 'VALIDACION', message: 'el valor excede el tamaño permitido' },
  '22003': { code: 'VALIDACION', message: 'el valor está fuera de rango' },
  // Concurrencia y bloqueos: reintentables.
  '40001': { code: 'BLOQUEO_TRANSITORIO', message: 'conflicto de serialización, reintenta' },
  '40P01': { code: 'BLOQUEO_TRANSITORIO', message: 'interbloqueo detectado, reintenta' },
  '55P03': { code: 'BLOQUEO_TRANSITORIO', message: 'el recurso está bloqueado, reintenta' },
  '57014': { code: 'BLOQUEO_TRANSITORIO', message: 'la consulta fue cancelada por tiempo' },
};

/** Extrae el SQLSTATE de un error de `pg` sin asumir su clase. */
export function sqlStateOf(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : null;
}

/** Devuelve el `ApiError` equivalente o `null` si el error no es de Postgres. */
export function errorDesdeSqlState(error: unknown): ApiError | null {
  const state = sqlStateOf(error);
  if (!state) return null;
  const mapping = SQLSTATE_MAP[state];
  if (!mapping) return null;
  return apiError(mapping.code, mapping.message, { sqlstate: state });
}
