import { createHash } from 'node:crypto';

/**
 * Los metadatos EXIF/XMP/IPTC se eliminan antes de guardar en R2 o enviar a
 * visión (00 §8). La operación es puramente binaria: no decodifica la imagen.
 *
 * - JPEG: se quitan APP1 (EXIF/XMP), APP13 (Photoshop/IPTC) y COM; el resto de
 *   segmentos se copia intacto hasta SOS.
 * - PNG: se quitan los chunks `eXIf`, `tEXt`, `iTXt` y `zTXt`.
 *
 * Un buffer con firma pero sin la estructura completa se devuelve intacto: es
 * preferible guardar bytes raros que truncar un archivo.
 */

const JPEG_APP1 = 0xe1;
const JPEG_APP13 = 0xed;
const JPEG_COM = 0xfe;
const JPEG_SOS = 0xda;
const JPEG_EOI = 0xd9;

function isJpeg(bytes: Buffer): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8;
}

function isPng(bytes: Buffer): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  );
}

function stripJpeg(bytes: Buffer): Buffer {
  const parts: Buffer[] = [Buffer.from([0xff, 0xd8])];
  let index = 2;
  let sawSos = false;

  while (index + 1 < bytes.length) {
    if (bytes[index] !== 0xff) {
      // Reinicio de sincronía: se conserva el resto tal cual.
      parts.push(bytes.subarray(index));
      break;
    }
    const marker = bytes[index + 1] ?? 0;
    index += 2;
    if (marker === 0xff) {
      // Byte de relleno entre marcadores.
      index -= 1;
      continue;
    }
    if (marker === JPEG_SOS) {
      sawSos = true;
      parts.push(Buffer.from([0xff, marker]), bytes.subarray(index));
      break;
    }
    if (marker === JPEG_EOI) {
      parts.push(Buffer.from([0xff, marker]));
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(Buffer.from([0xff, marker]));
      continue;
    }
    if (index + 2 > bytes.length) {
      parts.push(bytes.subarray(index - 2));
      break;
    }
    const length = bytes.readUInt16BE(index);
    if (length < 2 || index + length > bytes.length) {
      parts.push(bytes.subarray(index - 2));
      break;
    }
    const segmentEnd = index + length;
    const drop =
      marker === JPEG_APP1 || marker === JPEG_APP13 || marker === JPEG_COM;
    if (!drop) {
      parts.push(bytes.subarray(index - 2, segmentEnd));
    }
    index = segmentEnd;
  }

  return sawSos ? Buffer.concat(parts) : bytes;
}

function stripPng(bytes: Buffer): Buffer {
  const parts: Buffer[] = [bytes.subarray(0, 8)];
  let index = 8;
  let sawIhdr = false;
  let sawIend = false;
  while (index + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(index);
    const chunkEnd = index + 12 + length;
    if (chunkEnd > bytes.length) {
      parts.push(bytes.subarray(index));
      break;
    }
    const type = bytes.subarray(index + 4, index + 8).toString('ascii');
    if (type === 'IHDR') sawIhdr = true;
    if (type === 'IEND') sawIend = true;
    const drop = type === 'eXIf' || type === 'tEXt' || type === 'iTXt' || type === 'zTXt';
    if (!drop) parts.push(bytes.subarray(index, chunkEnd));
    index = chunkEnd;
    if (type === 'IEND') break;
  }
  if (index < bytes.length) {
    // Cola inesperada: se conserva para no truncar el archivo.
    parts.push(bytes.subarray(index));
  }
  return sawIhdr && sawIend ? Buffer.concat(parts) : bytes;
}

export function stripMetadata(bytes: Buffer): Buffer {
  if (!bytes || bytes.length === 0) return bytes;
  // La firma manda: un buffer que no es JPEG ni PNG se guarda tal cual.
  if (isJpeg(bytes)) return stripJpeg(bytes);
  if (isPng(bytes)) return stripPng(bytes);
  return bytes;
}

/** Huella estable del binario que se guarda (no del original con metadatos). */
export function sha256Hex(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
