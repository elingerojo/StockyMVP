import type { EnrolarInput } from '@stocky/shared';

/**
 * La invitación viaja en el fragmento (`#i=…`), que el navegador no envía al
 * servidor y por lo tanto no aparece en logs ni en `Referer` (00 §3.1). La app
 * lo lee de `location.hash`, lo canjea en un `POST` y lo borra de la barra.
 *
 * El tipo viene de `shared`: cambiar el contrato de `enrolarSchema` rompe el
 * typecheck del frontend y del backend a la vez (F1, aceptación 6).
 */
export function leerTokenDeFragmento(hash: string): EnrolarInput['token'] | null {
  const match = /(?:^#|&)i=([^&]+)/.exec(hash);
  const captured = match?.[1];
  if (!captured) return null;
  try {
    return decodeURIComponent(captured);
  } catch {
    return null;
  }
}

export function cuerpoDeEnrolar(
  token: EnrolarInput['token'],
  etiqueta: string,
): EnrolarInput {
  return { token, etiqueta };
}
