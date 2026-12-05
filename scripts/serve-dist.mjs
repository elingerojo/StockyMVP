/**
 * Servidor estatico minimo para el e2e local (F6).
 *
 * Sirve `frontend/dist/browser` con fallback de SPA, igual que el Worker de
 * Cloudflare, para que Playwright pueda probar el Service Worker sin red.
 * No sustituye al Worker: `/api/*` no se proxya, el e2e lo intercepta.
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";

const PUERTO = Number(process.env.PORT ?? 4173);
const RAIZ = resolve("frontend/dist/browser");

const TIPOS = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

if (!existsSync(RAIZ)) {
  console.error("Falta frontend/dist/browser. Ejecuta npm run build -w @stocky/frontend.");
  process.exit(1);
}

function archivoPara(ruta) {
  const pedida = normalize(join(RAIZ, decodeURIComponent(ruta)));
  if (!pedida.startsWith(RAIZ + sep) && pedida !== RAIZ) return join(RAIZ, "index.html");
  if (existsSync(pedida) && statSync(pedida).isFile()) return pedida;
  return join(RAIZ, "index.html");
}

createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PUERTO}`);
  const archivo = archivoPara(url.pathname);
  const ext = extname(archivo);

  // El shell y `sw.js` no se cachean; los assets con hash si.
  const cache =
    ext === ".html" || url.pathname === "/sw.js"
      ? "no-store"
      : "public, max-age=31536000, immutable";

  res.writeHead(200, {
    "Content-Type": TIPOS[ext] ?? "application/octet-stream",
    "Cache-Control": cache,
    "Service-Worker-Allowed": "/",
  });
  createReadStream(archivo).pipe(res);
}).listen(PUERTO, "127.0.0.1", () => {
  console.log(`e2e estatico en http://127.0.0.1:${PUERTO}`);
});
