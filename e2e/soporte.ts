import { expect, type Page } from "@playwright/test";
import { deflateSync } from "node:zlib";

function crc32(datos: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of datos) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(tipo: string, datos: Buffer): Buffer {
  const longitud = Buffer.alloc(4);
  longitud.writeUInt32BE(datos.length);
  const cuerpo = Buffer.concat([Buffer.from(tipo, "ascii"), datos]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(cuerpo));
  return Buffer.concat([longitud, cuerpo, crc]);
}

/**
 * PNG 512x512 con un objeto texturado sobre fondo claro. La vision real exige
 * `laplaciano >= 30` y brillo entre 0.12 y 0.95; un pixel plano daria
 * IMAGEN_INVALIDA y el e2e de `dev` nunca veria la captura resuelta.
 */
function pngTexturizado(): Buffer {
  const ancho = 512;
  const alto = 512;
  const filas: Buffer[] = [];

  for (let y = 0; y < alto; y += 1) {
    const fila = Buffer.alloc(1 + ancho * 3);
    fila[0] = 0;
    for (let x = 0; x < ancho; x += 1) {
      const nx = (x - ancho / 2) / (ancho / 2);
      const ny = (y - alto / 2) / (alto / 2);
      const dentro = nx * nx + ny * ny < 0.55;

      let r: number;
      let g: number;
      let b: number;
      if (dentro) {
        const banda = ((x >> 4) + (y >> 4)) % 2;
        const raya = ((x + y) >> 2) % 2;
        r = (banda ? 195 : 55) + (((x * 13 + y * 7) % 11) - 5);
        g = (raya ? 125 : 35) + (((x * 5 + y * 17) % 9) - 4);
        b = (banda ? 55 : 150) + (((x * 19 + y * 3) % 13) - 6);
      } else {
        const valor = 205 + (((x * 31 + y * 47) % 21) - 10);
        r = valor;
        g = valor;
        b = valor;
      }

      const indice = 1 + x * 3;
      fila[indice] = Math.max(0, Math.min(255, r));
      fila[indice + 1] = Math.max(0, Math.min(255, g));
      fila[indice + 2] = Math.max(0, Math.min(255, b));
    }
    filas.push(fila);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(ancho, 0);
  ihdr.writeUInt32BE(alto, 4);
  ihdr[8] = 8; // profundidad
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(filas))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * PNG 512x512 de un solo color. La varianza del Laplaciano es 0, así que la
 * vision real lo rechaza con `IMAGEN_INVALIDA` antes de gastar embedding. Es el
 * caso de calidad usada por el e2e de lote de F10.
 */
function pngPlano(): Buffer {
  const ancho = 512;
  const alto = 512;
  const filas: Buffer[] = [];
  for (let y = 0; y < alto; y += 1) {
    const fila = Buffer.alloc(1 + ancho * 3);
    fila[0] = 0;
    for (let x = 0; x < ancho; x += 1) {
      const indice = 1 + x * 3;
      fila[indice] = 150;
      fila[indice + 1] = 150;
      fila[indice + 2] = 150;
    }
    filas.push(fila);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(ancho, 0);
  ihdr.writeUInt32BE(alto, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.concat(filas))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const PNG_E2E = pngTexturizado();
const PNG_PLANO = pngPlano();

export function fotoPng(): { name: string; mimeType: string; buffer: Buffer } {
  return {
    name: "pieza-e2e.png",
    mimeType: "image/png",
    buffer: PNG_E2E,
  };
}

/** Imagen plana: la vision real la rechaza por calidad (`IMAGEN_INVALIDA`). */
export function fotoPlana(): { name: string; mimeType: string; buffer: Buffer } {
  return {
    name: "pieza-plana.png",
    mimeType: "image/png",
    buffer: PNG_PLANO,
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
