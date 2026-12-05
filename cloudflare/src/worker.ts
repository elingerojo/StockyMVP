/**
 * Worker de borde (F0): sirve el build del frontend y hace de proxy del API.
 *
 * Referencia: `plans/00-referencia.md` §4 y §5, `plans/03-operacion.md` §4.
 *
 * Reglas que este archivo hace cumplir:
 * 1. Un solo origen: la PWA y `/api` comparten host, asi que la cookie
 *    `__Host-sesion` es de primera parte (nada de CORS con credenciales).
 * 2. Pass-through de `text/event-stream`: la respuesta del API se devuelve tal
 *    cual, sin bufferizar, para que el progreso por SSE llegue vivo.
 * 3. No se reescriben `Set-Cookie` ni cabeceras de autenticacion.
 */

interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  ASSETS: AssetsBinding;
  API_ORIGIN: string;
}

/** Rutas que pertenecen al API y nunca se resuelven como asset. */
const RUTAS_API = ["/api", "/health", "/files"] as const;

function esRutaApi(pathname: string): boolean {
  return RUTAS_API.some(
    (prefijo) => pathname === prefijo || pathname.startsWith(`${prefijo}/`),
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (!esRutaApi(url.pathname)) {
      return env.ASSETS.fetch(request);
    }

    const destino = new URL(`${url.pathname}${url.search}`, env.API_ORIGIN);
    // `new Request(destino, request)` conserva metodo, cuerpo (streaming, sin
    // cargarlo en memoria) y cabeceras; el Host lo pone fetch.
    const haciaApi = new Request(destino, request);

    try {
      const respuesta = await fetch(haciaApi, { redirect: "manual" });
      // Se devuelve la respuesta del API sin reconstruir el cuerpo: asi
      // `text/event-stream` sigue en streaming y `Set-Cookie` pasa intacto.
      return respuesta;
    } catch {
      return new Response(
        JSON.stringify({ code: "API_NO_DISPONIBLE", message: "El API no responde" }),
        {
          status: 502,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "no-store",
          },
        },
      );
    }
  },
};
