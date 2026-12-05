/*
 * Service Worker del shell (F6).
 *
 * Cachea el shell y los assets criticos para que la app abra sin red. Nunca
 * toca `/api/*` ni `/files/*`: la sesion y el progreso no se sirven de cache,
 * y el navegador debe ver siempre la respuesta del Worker de Cloudflare.
 */
const CACHE = "stocky-shell-v1";
const SHELL = ["/", "/index.html"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        Promise.all(
          SHELL.map((url) =>
            cache.add(new Request(url, { cache: "reload" })).catch(() => undefined),
          ),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((claves) =>
        Promise.all(claves.filter((clave) => clave !== CACHE).map((clave) => caches.delete(clave))),
      )
      .then(() => self.clients.claim()),
  );
});

function esDeLaApp(url) {
  return (
    url.origin === self.location.origin &&
    !url.pathname.startsWith("/api/") &&
    !url.pathname.startsWith("/files/") &&
    url.pathname !== "/sw.js"
  );
}

self.addEventListener("fetch", (event) => {
  const solicitud = event.request;
  if (solicitud.method !== "GET") return;

  const url = new URL(solicitud.url);
  if (!esDeLaApp(url)) return;

  // Navegacion: red primero; si no hay red, el shell cacheado.
  if (solicitud.mode === "navigate") {
    event.respondWith(
      fetch(solicitud)
        .then((respuesta) => {
          const copia = respuesta.clone();
          caches.open(CACHE).then((cache) => cache.put("/index.html", copia));
          return respuesta;
        })
        .catch(() =>
          caches
            .match("/index.html")
            .then((hit) => hit || caches.match("/"))
            .then(
              (hit) =>
                hit ||
                new Response("La app aun no esta disponible sin red.", {
                  status: 503,
                  headers: { "Content-Type": "text/plain; charset=utf-8" },
                }),
            ),
        ),
    );
    return;
  }

  // Assets: cache primero, red de respaldo y se guarda lo nuevo.
  event.respondWith(
    caches.match(solicitud).then(
      (hit) =>
        hit ||
        fetch(solicitud)
          .then((respuesta) => {
            if (respuesta.ok && respuesta.type === "basic") {
              const copia = respuesta.clone();
              caches.open(CACHE).then((cache) => cache.put(solicitud, copia));
            }
            return respuesta;
          })
          .catch(() => hit),
    ),
  );
});
