import type { ObjectStorage, StoredObject } from './types';

/**
 * Almacenamiento en memoria para el ambiente delgado y las pruebas. Guarda por
 * clave exacta, así que la graduación copia de verdad el objeto y un fallo se
 * puede simular sin red.
 */
export class FakeObjectStorage implements ObjectStorage {
  readonly mode = 'fake' as const;
  private readonly objects = new Map<string, StoredObject>();

  async put(key: string, bytes: Buffer, mime: string): Promise<void> {
    this.objects.set(key, { bytes: Buffer.from(bytes), mime });
  }

  async get(key: string): Promise<StoredObject | null> {
    const object = this.objects.get(key);
    return object ? { bytes: Buffer.from(object.bytes), mime: object.mime } : null;
  }

  async copy(fromKey: string, toKey: string): Promise<void> {
    const object = this.objects.get(fromKey);
    if (!object) throw new Error(`storage: no existe la clave ${fromKey}`);
    this.objects.set(toKey, { bytes: Buffer.from(object.bytes), mime: object.mime });
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }

  async url(): Promise<string | null> {
    return null;
  }

  /** Lista por prefijo en orden estable; `catalogo/` solo se lista si se pide. */
  async list(prefix: string): Promise<string[]> {
    return [...this.objects.keys()].filter((key) => key.startsWith(prefix)).sort();
  }

  /** Solo para pruebas: inventario de claves existentes. */
  keys(): string[] {
    return [...this.objects.keys()];
  }
}
