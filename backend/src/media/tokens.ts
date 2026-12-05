import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Token opaco de `GET /files/:token` (F4).
 *
 * No expone `fotos.id` ni la clave de R2, y no cambia cuando el objeto se
 * retira: el cliente no puede seguir sirviendo del caché un pixel que ya no es
 * evidencia. Es un HMAC del id con un secreto del backend, así que sobrevive a
 * un reinicio y no necesita tabla nueva.
 */
function sign(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

export function encodeFileToken(fotoId: string, secret: string): string {
  const payload = Buffer.from(fotoId, 'utf8').toString('base64url');
  return `${payload}.${sign(secret, payload)}`;
}

export function decodeFileToken(token: string, secret: string): string | null {
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  const expected = sign(secret, payload);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    return Buffer.from(payload, 'base64url').toString('utf8');
  } catch {
    return null;
  }
}
