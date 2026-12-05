/**
 * Compresión local antes de subir: el multiplexor del API acepta hasta 15 MB,
 * pero una foto de teléfono sin tocar lo rebasa con facilidad. El EXIF lo
 * elimina el backend al guardar; aquí solo se escala y se recodifica.
 */
const LADO_MAXIMO = 1600;
const CALIDAD_JPEG = 0.85;

export async function comprimirFoto(archivo: File): Promise<Blob> {
  if (!archivo.type.startsWith("image/")) return archivo;

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(archivo);
    const mayor = Math.max(bitmap.width, bitmap.height);
    const escala = mayor > LADO_MAXIMO ? LADO_MAXIMO / mayor : 1;
    const ancho = Math.max(1, Math.round(bitmap.width * escala));
    const alto = Math.max(1, Math.round(bitmap.height * escala));

    const canvas = document.createElement("canvas");
    canvas.width = ancho;
    canvas.height = alto;
    const contexto = canvas.getContext("2d");
    if (!contexto) return archivo;

    contexto.drawImage(bitmap, 0, 0, ancho, alto);
    const reducida = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, "image/jpeg", CALIDAD_JPEG);
    });
    // Si el navegador no puede recodificar, se sube el original.
    return reducida ?? archivo;
  } catch {
    return archivo;
  } finally {
    bitmap?.close();
  }
}

/** Identificador idempotente de la captura: reintentar no duplica la fila. */
export function nuevoClientCapturaId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `cap-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * `client_lote_id` determinista por contenido: reintentar el mismo envio
 * devuelve el lote original (I19) sin añadir items ni duplicar capturas.
 */
export function clientLoteIdPara(ids: readonly string[]): string {
  const base = [...ids].sort().join("|");
  let hash = 5381;
  for (let i = 0; i < base.length; i += 1) {
    hash = ((hash * 33) ^ base.charCodeAt(i)) >>> 0;
  }
  return `lote-${hash.toString(36)}-${ids.length}`;
}
