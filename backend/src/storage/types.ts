/**
 * Un solo cuaderno de imágenes (D33): originales bajo `tmp/` o `catalogo/`.
 * El almacenamiento no conoce dueños ni nombres de archivo; solo claves.
 */
export type StorageShelf = 'tmp' | 'catalogo';

export interface StoredObject {
  bytes: Buffer;
  mime: string;
}

export interface ObjectStorage {
  readonly mode: 'fake' | 'live';
  put(key: string, bytes: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<StoredObject | null>;
  /** Graduación: copia el objeto a `catalogo/` sin cambiar la fila de `fotos`. */
  copy(fromKey: string, toKey: string): Promise<void>;
  delete(key: string): Promise<void>;
  /** URL firmada en `live`; `null` en `fake`, donde sirve `GET /files/:token`. */
  url(key: string): Promise<string | null>;
  /**
   * Lista claves por prefijo. F7 lo usa solo para `tmp/`: `catalogo/` nunca se
   * lista, y así la revisión de huérfanos no cruza la evidencia permanente.
   */
  list(prefix: string): Promise<string[]>;
}
