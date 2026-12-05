import { redactSecrets } from '../env-load';

/**
 * F9 — redacción de logs y eventos.
 *
 * El criterio de la fase es que ningún log contenga una imagen, un vector ni un
 * token (02 F9, aceptación 3). La redacción cubre las tres formas en que esos
 * datos podrían aparecer:
 * 1. claves sensibles en un objeto (`authorization`, `token`, `DATABASE_URL`…),
 * 2. cadenas con credenciales embebidas (`postgresql://…`, `Bearer …`),
 * 3. cargas binarias o numéricas largas (una foto, un embedding de 768d).
 */

/** Claves cuyo valor nunca se registra, sin importar el nivel de anidación. */
const CLAVE_SENSIBLE =
  /(token|password|passwd|contrase(?:n|ñ)a|authorization|auth|database_url|dsn|secret|cookie|api[_-]?key|admin[_-]?pin|session)/i;

/** Un vector de 768 dimensiones no es un log: se resume a su longitud. */
const MIN_VECTOR = 32;
const MAX_CADENA = 600;
const MAX_ARRAY = 20;
const MAX_PROFUNDIDAD = 6;

function esVector(value: readonly unknown[]): boolean {
  return (
    value.length >= MIN_VECTOR &&
    value.every((item) => typeof item === 'number' && Number.isFinite(item))
  );
}

function bytesDe(value: unknown): number | null {
  if (Buffer.isBuffer(value)) return value.length;
  if (ArrayBuffer.isView(value)) return value.byteLength;
  if (value instanceof ArrayBuffer) return value.byteLength;
  return null;
}

/**
 * Versión segura de cualquier valor para un log o un evento de Sentry. Devuelve
 * una estructura JSON serializable; nunca devuelve el original.
 */
export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > MAX_PROFUNDIDAD) return '[PROFUNDIDAD_MAXIMA]';
  if (value === null || value === undefined) return value;

  const bytes = bytesDe(value);
  if (bytes !== null) return `[BINARIO ${bytes} bytes]`;

  switch (typeof value) {
    case 'string':
      return redactText(value).slice(0, MAX_CADENA);
    case 'number':
    case 'boolean':
      return value;
    case 'bigint':
      return value.toString();
    case 'function':
      return '[FUNCION]';
    case 'symbol':
      return value.toString();
    default:
      break;
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactText(value.message),
      // El stack puede contener rutas locales; se conserva sin credenciales.
      stack: value.stack ? redactText(value.stack).slice(0, 2000) : undefined,
    };
  }

  if (Array.isArray(value)) {
    if (esVector(value)) return `[VECTOR ${value.length} dimensiones]`;
    const visibles = value.slice(0, MAX_ARRAY).map((item) => redactValue(item, depth + 1));
    return value.length > MAX_ARRAY
      ? [...visibles, `[${value.length - MAX_ARRAY} elementos omitidos]`]
      : visibles;
  }

  if (typeof value === 'object') {
    const salida: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      salida[key] = CLAVE_SENSIBLE.test(key) ? '[REDACTADO]' : redactValue(item, depth + 1);
    }
    return salida;
  }

  return String(value);
}

/** Redacta un objeto de campos de log, sin mutar la entrada. */
export function redactForLog(fields: Record<string, unknown>): Record<string, unknown> {
  return redactValue(fields) as Record<string, unknown>;
}

/**
 * Redacta una cadena suelta. `redactSecrets` de `env-load` ya cubre URLs de
 * conexión y pares `clave=valor`; aquí se añaden los encabezados que suelen
 * escaparse desde una respuesta HTTP o un error de SDK.
 */
export function redactText(text: string): string {
  return redactSecrets(text)
    .replace(/bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTADO]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[JWT_REDACTADO]');
}
