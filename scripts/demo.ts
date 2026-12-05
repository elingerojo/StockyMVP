/**
 * F10 — demo reproducible de cierre sobre `dev`.
 *
 * La semilla fija el catálogo sintético (`generarCatalogoDemo`), las fotos y el
 * orden de las capturas. La demo da de alta el catálogo, aplica su libro
 * inicial, recaptura cada pieza y termina imprimiendo su propio veredicto.
 *
 * Uso:
 *   npm run demo
 *   npm run demo -- --semilla=stocky-f10 --conservar
 *
 * `--conservar` deja el catálogo y las capturas en `dev` para inspección; por
 * defecto la demo limpia solo lo que ella creó, igual que el e2e.
 */
import { deflateSync } from 'node:zlib';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { generarCatalogoDemo, resumenDemo, type DemoVariante } from '@stocky/shared';
import { loadConfig } from '../backend/src/config';
import { loadDotEnv, redactSecrets } from '../backend/src/env-load';
import {
  abrirContexto,
  api,
  capturar,
  cerrarSesion,
  limpiarContexto,
  subirFoto,
  validarDestinoDev,
  type DevContexto,
  type FotoBytes,
} from './dev-api';

// ---------------------------------------------------------------------------
// PNG determinista: la forma cambia con el índice para que dos piezas
// distintas no compartan embedding. La calidad siempre supera el mínimo de
// vision (contraste alto dentro del objeto).
// ---------------------------------------------------------------------------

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
  const cuerpo = Buffer.concat([Buffer.from(tipo, 'ascii'), datos]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(cuerpo));
  return Buffer.concat([longitud, cuerpo, crc]);
}

const PALETA = [
  [
    { r: 200, g: 55, b: 55 },
    { r: 245, g: 200, b: 65 },
  ],
  [
    { r: 45, g: 110, b: 205 },
    { r: 225, g: 225, b: 225 },
  ],
  [
    { r: 25, g: 135, b: 110 },
    { r: 240, g: 150, b: 60 },
  ],
  [
    { r: 120, g: 60, b: 170 },
    { r: 235, g: 235, b: 120 },
  ],
  [
    { r: 190, g: 90, b: 20 },
    { r: 60, g: 60, b: 60 },
  ],
  [
    { r: 20, g: 60, b: 110 },
    { r: 250, g: 120, b: 140 },
  ],
] as const;

function patron(indice: number): FotoBytes {
  const ancho = 512;
  const alto = 512;
  const [oscuro, claro] = PALETA[indice % PALETA.length] as readonly [
    { r: number; g: number; b: number },
    { r: number; g: number; b: number },
  ];
  const forma = indice % 4;
  const filas: Buffer[] = [];

  for (let y = 0; y < alto; y += 1) {
    const fila = Buffer.alloc(1 + ancho * 3);
    fila[0] = 0;
    for (let x = 0; x < ancho; x += 1) {
      const nx = (x - ancho / 2) / (ancho / 2);
      const ny = (y - alto / 2) / (alto / 2);
      const dentro = nx * nx + ny * ny < 0.55;
      let color: { r: number; g: number; b: number };
      if (!dentro) {
        const valor = 205 + (((x * 31 + y * 47) % 21) - 10);
        color = { r: valor, g: valor, b: valor };
      } else {
        let franja: boolean;
        if (forma === 0) franja = ((x >> 4) & 1) === 0;
        else if (forma === 1) franja = ((y >> 4) & 1) === 0;
        else if (forma === 2) franja = (((x >> 5) + (y >> 5)) & 1) === 0;
        else franja = (((x + y) >> 4) & 1) === 0;
        color = franja ? oscuro : claro;
      }
      const base = 1 + x * 3;
      fila[base] = Math.max(0, Math.min(255, color.r));
      fila[base + 1] = Math.max(0, Math.min(255, color.g));
      fila[base + 2] = Math.max(0, Math.min(255, color.b));
    }
    filas.push(fila);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(ancho, 0);
  ihdr.writeUInt32BE(alto, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return {
    name: `demo-${indice}.png`,
    mimeType: 'image/png',
    buffer: Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(Buffer.concat(filas))),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  };
}

// ---------------------------------------------------------------------------

function argumento(prefijo: string): string | undefined {
  const encontrado = process.argv.find((valor) => valor.startsWith(`${prefijo}=`));
  return encontrado?.slice(prefijo.length + 1);
}

interface PiezaDemo {
  productoId: string;
  skuId: string;
  foto: FotoBytes;
  etiqueta: string;
  altaActiva: boolean;
}

async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();

  const seed = argumento('--semilla') ?? process.env.DEMO_SEED ?? 'stocky-f10';
  const conservar = process.argv.includes('--conservar');
  const catalogo = generarCatalogoDemo(seed);
  const resumen = resumenDemo(catalogo);
  const marca = `${Date.now().toString(36)}`;
  console.log(
    `demo: semilla=${seed} productos=${resumen.productos} variantes=${resumen.variantes} fotos=${resumen.fotos} movimientos=${resumen.movimientos}`,
  );

  // `--plan` imprime el catálogo determinista sin tocar `dev`.
  if (process.argv.includes('--plan')) {
    console.log(JSON.stringify(catalogo, null, 2));
    console.log(`VEREDICTO: OK — plan reproducible para la semilla ${seed} (sin red).`);
    return;
  }

  validarDestinoDev(config);
  const ctx = await abrirContexto(config, 'f10 demo', 'intermedio');
  const piezas = new Map<string, PiezaDemo>();
  let altasOk = 0;
  let movimientosOk = 0;
  const capturas: { etiqueta: string; salida: string; motivo: string; ok: boolean }[] = [];

  try {
    for (let indiceProducto = 0; indiceProducto < catalogo.productos.length; indiceProducto += 1) {
      const producto = catalogo.productos[indiceProducto];
      for (let indiceVariante = 0; indiceVariante < producto.variantes.length; indiceVariante += 1) {
        const variante = producto.variantes[indiceVariante] as DemoVariante;
        const indiceFoto = indiceProducto * 2 + indiceVariante;
        const foto = patron(indiceFoto);
        const fotoA = await subirFoto(ctx, foto);
        const fotoB = await subirFoto(ctx, foto);

        const alta = await api<{
          producto_id?: string;
          sku_id?: string;
          estado_catalogo?: string;
          faltantes?: string[];
        }>(ctx, '/api/v1/productos', {
          timeoutMs: 180_000,
          json: {
            nombre: `${producto.nombre} ${variante.color_nombre} ${marca}`,
            categoria_nombre: producto.categoria,
            ubicacion_nombres: [producto.ubicacion],
            foto_ids: [fotoA, fotoB],
            sku: {
              codigo: `${variante.codigo}-${marca}`,
              atributos: variante.atributos,
              precio: variante.precio,
              costo_referencia: variante.costo_referencia,
              color_hex: variante.color_hex,
            },
          },
        });
        if (alta.body?.producto_id) ctx.productoIds.push(alta.body.producto_id);
        if (alta.body?.sku_id) ctx.skuIds.push(alta.body.sku_id);
        const altaActiva = alta.status === 201 && alta.body?.estado_catalogo === 'ACTIVO';
        if (altaActiva) altasOk += 1;
        if (!alta.body?.producto_id || !alta.body?.sku_id) {
          throw new Error(`demo: alta sin ids (${alta.status}).`);
        }
        const etiqueta = `${producto.nombre} / ${variante.color_nombre}`;
        piezas.set(`${indiceProducto}-${indiceVariante}`, {
          productoId: alta.body.producto_id,
          skuId: alta.body.sku_id,
          foto,
          etiqueta,
          altaActiva,
        });
      }
    }

    for (const movimiento of catalogo.movimientos) {
      const pieza = piezas.get(`${movimiento.producto}-${movimiento.variante}`);
      if (!pieza) continue;
      const respuesta = await api(ctx, '/api/v1/movimientos', {
        json: {
          sku_id: pieza.skuId,
          tipo: movimiento.tipo,
          cantidad: movimiento.cantidad,
          client_movimiento_id: `demo-${marca}-${movimiento.producto}-${movimiento.variante}-${movimiento.tipo}`,
        },
      });
      if (respuesta.status === 201) movimientosOk += 1;
    }

    for (const [clave, pieza] of piezas) {
      const captura = await capturar(ctx, `demo-cap-${marca}-${clave}`, pieza.foto);
      const candidatos = (captura.body?.candidatos ?? []) as { producto_id?: string | null }[];
      const acerto = candidatos.some((candidato) => candidato.producto_id === pieza.productoId);
      capturas.push({
        etiqueta: pieza.etiqueta,
        salida: String(captura.body?.salida ?? '-'),
        motivo: String(captura.body?.motivo ?? '-'),
        ok: captura.status === 201 && acerto,
      });
    }

    console.log('\npieza                             alta    captura  salida   motivo');
    const piezasLista = [...piezas.values()];
    for (let indice = 0; indice < capturas.length; indice += 1) {
      const fila = capturas[indice];
      const altaActiva = piezasLista[indice]?.altaActiva ?? false;
      console.log(
        `${fila.etiqueta.padEnd(33)} ${(altaActiva ? 'ACTIVO' : 'FALLO').padEnd(7)} ${(fila.ok ? 'match' : 'falla').padEnd(8)} ${fila.salida.padEnd(8)} ${fila.motivo}`,
      );
    }

    const capturasOk = capturas.filter((fila) => fila.ok).length;
    const veredicto =
      altasOk === resumen.variantes &&
      movimientosOk === resumen.movimientos &&
      capturasOk === piezasLista.length;
    console.log(
      `\ndemo: altas=${altasOk}/${resumen.variantes} movimientos=${movimientosOk}/${resumen.movimientos} capturas=${capturasOk}/${piezasLista.length}`,
    );
    console.log(
      veredicto
        ? `VEREDICTO: OK — la demo reprodujo el catálogo sintético sobre dev (semilla ${seed}).`
        : `VEREDICTO: FALLA — revisa las filas marcadas (semilla ${seed}).`,
    );
    if (!veredicto) process.exitCode = 1;

    try {
      await mkdir('.data', { recursive: true });
      await writeFile(
        '.data/f10-demo.json',
        JSON.stringify(
          {
            semilla: seed,
            ejecutado_en: new Date().toISOString(),
            origen: process.env.E2E_ORIGIN ?? 'https://stocky.elingerojo.workers.dev',
            resumen,
            altas_ok: altasOk,
            movimientos_ok: movimientosOk,
            capturas,
            veredicto,
          },
          null,
          2,
        ),
        'utf8',
      );
      console.log('demo: reporte en .data/f10-demo.json');
    } catch (error) {
      console.error('demo: no se pudo escribir el reporte', error instanceof Error ? error.message : error);
    }
  } finally {
    if (conservar) {
      await cerrarSesion(ctx);
      console.log('demo: datos conservados en dev (--conservar).');
    } else {
      const limpieza = await limpiarContexto(ctx);
      console.log(
        limpieza.conservados
          ? 'demo: datos conservados en dev: sin R2_MODE=live no se pueden retirar los objetos de catalogo/ (sin huerfanos).'
          : `demo: limpieza objetos=${limpieza.objetos} errores=${limpieza.errores.length}.`,
      );
    }
  }
}

main()
  .catch((error: unknown) => {
    console.error('demo: error', redactSecrets(error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  })
  .finally(() => {
    // El veredicto ya se imprimió; se fuerza la salida para no quedar colgado
    // por conexiones keep-alive del fetch.
    setTimeout(() => process.exit(process.exitCode ?? 0), 250);
  });
