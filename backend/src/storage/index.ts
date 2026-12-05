import type { AppConfig } from '../config';
import { FakeObjectStorage } from './fake';
import { R2ObjectStorage } from './live';
import type { ObjectStorage, StorageShelf } from './types';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * Claves con fecha bajo cada estantería: `tmp/AAAA/MM/DD/<uuid>` y
 * `catalogo/AAAA/MM/DD/<uuid>`. Así ambos barridos listan por prefijo y nunca
 * cruzan el bucket completo (F7).
 */
export function shelfKey(
  prefix: string,
  shelf: StorageShelf,
  id: string,
  date: Date = new Date(),
): string {
  const yyyy = date.getUTCFullYear();
  const mm = pad(date.getUTCMonth() + 1);
  const dd = pad(date.getUTCDate());
  return `${prefix}${shelf}/${yyyy}/${mm}/${dd}/${id}`;
}

/** La graduación conserva la fecha original del objeto y cambia de estantería. */
export function graduateKey(prefix: string, tmpKey: string, id: string): string {
  const match = /(?:^|\/)(\d{4})\/(\d{2})\/(\d{2})\//.exec(tmpKey);
  if (!match) return shelfKey(prefix, 'catalogo', id);
  const [, yyyy, mm, dd] = match;
  return `${prefix}catalogo/${yyyy}/${mm}/${dd}/${id}`;
}

export function isTmpKey(key: string): boolean {
  return /(^|\/)tmp\//.test(key);
}

export function isCatalogoKey(key: string): boolean {
  return /(^|\/)catalogo\//.test(key);
}

/**
 * `fake` es el almacenamiento en memoria del ambiente delgado; `live` exige
 * bucket, endpoint y claves. Faltar credenciales en `live` es un error de
 * configuración, no un fallo silencioso.
 */
export function createObjectStorage(config: AppConfig): ObjectStorage {
  if (config.r2Mode === 'fake') return new FakeObjectStorage();
  if (
    !config.r2Endpoint ||
    !config.r2Bucket ||
    !config.r2AccessKeyId ||
    !config.r2SecretAccessKey
  ) {
    throw new Error(
      'R2_MODE=live requiere R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID y R2_SECRET_ACCESS_KEY',
    );
  }
  return new R2ObjectStorage({
    endpoint: config.r2Endpoint,
    bucket: config.r2Bucket,
    accessKeyId: config.r2AccessKeyId,
    secretAccessKey: config.r2SecretAccessKey,
    publicBaseUrl: config.r2PublicBaseUrl,
  });
}

export * from './types';
export { FakeObjectStorage } from './fake';
export { R2ObjectStorage } from './live';
