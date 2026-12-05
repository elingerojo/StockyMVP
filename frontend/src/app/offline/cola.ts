import type {
  BandejaEstado,
  CapturaResponse,
  ColaEstado,
  ColaTipo,
  EntradaCola,
} from "@stocky/shared";
import { elegirDescartePorCuota } from "@stocky/shared";

/**
 * Indice local de la cola offline (F6).
 *
 * IndexedDB es la unica copia de una foto mientras el servidor no la recibe,
 * asi que este modulo nunca borra por su cuenta: el descarte es una accion
 * explicita y la unica excepcion es la cuota del navegador, que retira el
 * elemento mas antiguo de la cola y jamas una foto de la Bandeja (D31).
 */

export interface EntradaAlmacenada extends EntradaCola {
  /** Binario comprimido de la captura o de la foto de Bandeja. */
  foto?: Blob;
  categoria_id?: string | null;
  /** Cuerpo ya listo de un movimiento pendiente. */
  payload?: Record<string, unknown>;
}

const DB_NOMBRE = "stocky-offline";
const DB_VERSION = 1;
const STORE_COLA = "cola";
const STORE_META = "meta";
const STORE_RESULTADOS = "resultados";
const MAX_RESULTADOS_LOCALES = 20;

let dbPromise: Promise<IDBDatabase> | null = null;

function abrir(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB no esta disponible en este navegador"));
      return;
    }
    const solicitud = indexedDB.open(DB_NOMBRE, DB_VERSION);
    solicitud.onupgradeneeded = () => {
      const db = solicitud.result;
      if (!db.objectStoreNames.contains(STORE_COLA)) {
        const cola = db.createObjectStore(STORE_COLA, { keyPath: "id" });
        cola.createIndex("tipo", "tipo", { unique: false });
        cola.createIndex("creado_en", "creado_en", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: "clave" });
      }
      if (!db.objectStoreNames.contains(STORE_RESULTADOS)) {
        db.createObjectStore(STORE_RESULTADOS, { keyPath: "captura_id" });
      }
    };
    solicitud.onsuccess = () => resolve(solicitud.result);
    solicitud.onerror = () =>
      reject(solicitud.error ?? new Error("No se pudo abrir la cola local"));
    solicitud.onblocked = () =>
      reject(new Error("La cola local esta bloqueada por otra pestana"));
  });
  return dbPromise;
}

function pedir<T>(solicitud: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    solicitud.onsuccess = () => resolve(solicitud.result);
    solicitud.onerror = () => reject(solicitud.error ?? new Error("Fallo de IndexedDB"));
  });
}

function completar(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("Transaccion abortada"));
    tx.onabort = () => reject(tx.error ?? new Error("Transaccion abortada"));
  });
}

function esCuotaLlena(error: unknown): boolean {
  return (
    typeof DOMException !== "undefined" &&
    error instanceof DOMException &&
    (error.name === "QuotaExceededError" || error.name === "NS_ERROR_DOM_QUOTA_REACHED")
  );
}

async function poner(entrada: EntradaAlmacenada): Promise<void> {
  const db = await abrir();
  const tx = db.transaction(STORE_COLA, "readwrite");
  tx.objectStore(STORE_COLA).put(entrada);
  await completar(tx);
}

export interface GuardadoCola {
  cuotaLiberada: boolean;
  descartadoId: string | null;
}

/**
 * Guarda una entrada. Si la cuota del navegador esta llena, descarta el
 * elemento mas antiguo que no sea de la Bandeja, lo informa y reintenta una
 * sola vez.
 */
export async function guardarEntrada(entrada: EntradaAlmacenada): Promise<GuardadoCola> {
  try {
    await poner(entrada);
    return { cuotaLiberada: false, descartadoId: null };
  } catch (error) {
    if (!esCuotaLlena(error)) throw error;
    const actuales = await listarCola();
    const descarte = elegirDescartePorCuota(actuales);
    if (!descarte) throw error;
    await eliminarEntrada(descarte.id);
    await poner(entrada);
    return { cuotaLiberada: true, descartadoId: descarte.id };
  }
}

export async function listarCola(): Promise<EntradaAlmacenada[]> {
  const db = await abrir();
  const tx = db.transaction(STORE_COLA, "readonly");
  const entradas = await pedir(tx.objectStore(STORE_COLA).getAll());
  return (entradas as EntradaAlmacenada[])
    .slice()
    .sort((a, b) => a.creado_en.localeCompare(b.creado_en));
}

export async function obtenerEntrada(id: string): Promise<EntradaAlmacenada | null> {
  const db = await abrir();
  const tx = db.transaction(STORE_COLA, "readonly");
  const entrada = await pedir(tx.objectStore(STORE_COLA).get(id));
  return (entrada as EntradaAlmacenada | undefined) ?? null;
}

export async function actualizarEntrada(
  id: string,
  cambios: Partial<Omit<EntradaAlmacenada, "id" | "tipo" | "creado_en">>,
): Promise<EntradaAlmacenada | null> {
  const actual = await obtenerEntrada(id);
  if (!actual) return null;
  const actualizada: EntradaAlmacenada = { ...actual, ...cambios };
  await poner(actualizada);
  return actualizada;
}

export async function eliminarEntrada(id: string): Promise<void> {
  const db = await abrir();
  const tx = db.transaction(STORE_COLA, "readwrite");
  tx.objectStore(STORE_COLA).delete(id);
  await completar(tx);
}

// ---------------------------------------------------------------------------
// Metadatos: el ultimo `flags` conocido no es una credencial, solo capacidad
// ---------------------------------------------------------------------------

interface MetaFila<T> {
  clave: string;
  valor: T;
}

export async function leerMeta<T>(clave: string, porDefecto: T): Promise<T> {
  try {
    const db = await abrir();
    const tx = db.transaction(STORE_META, "readonly");
    const fila = (await pedir(tx.objectStore(STORE_META).get(clave))) as
      | MetaFila<T>
      | undefined;
    return fila ? fila.valor : porDefecto;
  } catch {
    return porDefecto;
  }
}

export async function escribirMeta<T>(clave: string, valor: T): Promise<void> {
  const db = await abrir();
  const tx = db.transaction(STORE_META, "readwrite");
  tx.objectStore(STORE_META).put({ clave, valor } satisfies MetaFila<T>);
  await completar(tx);
}

// ---------------------------------------------------------------------------
// Resultados locales de la rafaga: la foto se libera, el resultado se conserva
// ---------------------------------------------------------------------------

export async function guardarResultado(respuesta: CapturaResponse): Promise<void> {
  const db = await abrir();
  const tx = db.transaction(STORE_RESULTADOS, "readwrite");
  tx.objectStore(STORE_RESULTADOS).put(respuesta);
  await completar(tx);

  // Tope local prudente: los resultados son comodidad, no auditoria.
  const claves = await clavesDeResultados();
  if (claves.length > MAX_RESULTADOS_LOCALES) {
    await Promise.all(
      claves.slice(0, claves.length - MAX_RESULTADOS_LOCALES).map((clave) =>
        eliminarResultado(String(clave)),
      ),
    );
  }
}

async function clavesDeResultados(): Promise<IDBValidKey[]> {
  const db = await abrir();
  const tx = db.transaction(STORE_RESULTADOS, "readonly");
  return pedir(tx.objectStore(STORE_RESULTADOS).getAllKeys());
}

export async function listarResultados(): Promise<CapturaResponse[]> {
  try {
    const db = await abrir();
    const tx = db.transaction(STORE_RESULTADOS, "readonly");
    const todos = (await pedir(tx.objectStore(STORE_RESULTADOS).getAll())) as CapturaResponse[];
    return todos;
  } catch {
    return [];
  }
}

export async function eliminarResultado(capturaId: string): Promise<void> {
  const db = await abrir();
  const tx = db.transaction(STORE_RESULTADOS, "readwrite");
  tx.objectStore(STORE_RESULTADOS).delete(capturaId);
  await completar(tx);
}

export function nuevaEntrada(input: {
  id: string;
  tipo: ColaTipo;
  estadoBandeja?: BandejaEstado;
  foto?: Blob;
  categoriaId?: string | null;
  payload?: Record<string, unknown>;
}): EntradaAlmacenada {
  const creado = new Date().toISOString();
  const estado: ColaEstado = "pending";
  return {
    id: input.id,
    tipo: input.tipo,
    creado_en: creado,
    intentos: 0,
    estado,
    proximo_intento_en: null,
    ultimo_error: null,
    ...(input.estadoBandeja ? { estado_bandeja: input.estadoBandeja } : {}),
    ...(input.foto ? { foto: input.foto } : {}),
    ...(input.categoriaId !== undefined ? { categoria_id: input.categoriaId } : {}),
    ...(input.payload ? { payload: input.payload } : {}),
  };
}
