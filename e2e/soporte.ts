import { expect, type Page } from "@playwright/test";

/** PNG 1x1 valido; `comprimirFoto` lo recodifica a JPEG. */
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

export function fotoPng(): { name: string; mimeType: string; buffer: Buffer } {
  return {
    name: "pieza-e2e.png",
    mimeType: "image/png",
    buffer: Buffer.from(PNG_BASE64, "base64"),
  };
}

/**
 * Espera a que el Service Worker controle la pagina; en la primera visita
 * `clients.claim()` puede necesitar una recarga.
 */
export async function esperarServiceWorker(page: Page): Promise<void> {
  try {
    await page.waitForFunction(() => navigator.serviceWorker?.controller !== null, null, {
      timeout: 10_000,
    });
  } catch {
    await page.reload();
    await page.waitForFunction(() => navigator.serviceWorker?.controller !== null, null, {
      timeout: 20_000,
    });
  }
}

/** Carga la app local servida por `scripts/serve-dist.mjs` con el SW forzado. */
export async function abrirAppLocal(page: Page): Promise<void> {
  await page.goto("/?sw=1");
  await expect(page.getByTestId("input-captura")).toBeAttached();
  await esperarServiceWorker(page);
  // La recarga asegura que los assets ya pasaron por la cache del SW.
  await page.reload();
  await expect(page.getByTestId("input-captura")).toBeAttached();
}

export function respuestaCaptura(indice: number) {
  const sufijo = String(indice).padStart(12, "0");
  return {
    captura_id: `10000000-0000-4000-8000-${sufijo}`,
    decision: "PRODUCTOS",
    motivo: "coincidencia_variante",
    salida: "E0_V",
    presentacion_version: 1,
    candidatos: [
      {
        nivel: "SKU",
        id: "20000000-0000-4000-8000-000000000001",
        producto_id: "30000000-0000-4000-8000-000000000001",
        score: 0.97,
        delta_e: 2.1,
        codigo: "SKU-E2E",
      },
    ],
    metricas: { s1: 0.97, gap: 0.2, std: 0.01, range: 0.02, parametros_version: 4 },
    flags: { puede_lote: true, puede_catalogo: true },
    params: { parametros_version: 4 },
  };
}
