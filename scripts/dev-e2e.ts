/**
 * F10 — e2e definitivo dentro de `dev`.
 *
 * Cubre las aceptaciones 2, 3, 4 (replay idempotente de API) y 5 de
 * `plans/02-fases.md` contra el Worker de Cloudflare, Neon `dev`, R2 `dev/` y
 * vision real. El navegador y la cola offline se ejercen además con
 * `npm run e2e:dev` (Playwright); aquí se comprueba que tres reintentos dejan
 * una sola fila por tabla.
 *
 * Cada escenario enrola su propio aparato temporal, eleva esa misma sesión,
 * fija el preset `intermedio` cuando necesita lotes y limpia al final solo las
 * filas que creó. Nunca apunta a producción y nunca imprime tokens.
 *
 * Uso:
 *   npm run e2e:dev:completo
 *   npm run e2e:dev:completo -- --escenario=definitivo --escenario=lotes
 */
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import type { AppConfig } from '../backend/src/config';
import { loadConfig } from '../backend/src/config';
import { loadDotEnv, redactSecrets } from '../backend/src/env-load';
import {
  abrirContexto,
  api,
  capturar,
  esperarLote,
  leerEventosLote,
  limpiarContexto,
  origenDev,
  subirFoto,
  validarDestinoDev,
  type DevContexto,
} from './dev-api';
import { fotoPng, fotoPlana } from '../e2e/soporte';

interface Check {
  nombre: string;
  ok: boolean;
  detalle: string;
}

type Escenario = 'definitivo' | 'variantes' | 'lotes' | 'offline';

const ESCENARIOS: readonly Escenario[] = ['definitivo', 'variantes', 'lotes', 'offline'];

function add(checks: Check[], nombre: string, ok: boolean, detalle: string): boolean {
  checks.push({ nombre, ok, detalle });
  console.log(`${ok ? 'OK  ' : 'FALLA'} ${nombre.padEnd(42)} ${detalle}`);
  return ok;
}

function sufijo(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;
}

/** Evidencia durable del escenario, legible aunque la terminal se corte. */
async function guardarReporte(escenario: Escenario, checks: Check[]): Promise<void> {
  try {
    await mkdir('.data', { recursive: true });
    const reporte = {
      escenario,
      origen: origenDev(),
      ejecutado_en: new Date().toISOString(),
      total: checks.length,
      fallos: checks.filter((check) => !check.ok).map((check) => check.nombre),
      checks,
    };
    const ruta = `.data/f10-e2e-${escenario}.json`;
    await writeFile(ruta, JSON.stringify(reporte, null, 2), 'utf8');
    console.log(`F10 e2e: reporte en ${ruta}`);
  } catch (error) {
    console.error(
      'F10 e2e: no se pudo escribir el reporte',
      redactSecrets(error instanceof Error ? error.message : String(error)),
    );
  }
}

async function contar(ctx: DevContexto, sql: string, valores: unknown[] = []): Promise<number> {
  const resultado = await ctx.pool.query<{ n: number }>(sql, valores);
  return Number(resultado.rows[0]?.n ?? -1);
}

async function conContexto(
  config: AppConfig,
  nombre: string,
  preset: 'intermedio' | null,
  cuerpo: (ctx: DevContexto, checks: Check[]) => Promise<void>,
): Promise<Check[]> {
  const checks: Check[] = [];
  let ctx: DevContexto | null = null;
  try {
    ctx = await abrirContexto(config, nombre, preset);
    await cuerpo(ctx, checks);
  } catch (error) {
    add(checks, `${nombre}: sin excepción`, false, redactSecrets(error instanceof Error ? error.message : String(error)));
  } finally {
    if (ctx) {
      const limpieza = await limpiarContexto(ctx);
      add(
        checks,
        `${nombre}: limpieza`,
        limpieza.errores.length === 0,
        limpieza.conservados
          ? 'datos conservados: sin R2_MODE=live no se pueden retirar los objetos de catalogo/'
          : `objetos=${limpieza.objetos} errores=${limpieza.errores.length}`,
      );
    }
  }
  return checks;
}

/**
 * Aceptación 2: cold start (cuando el catálogo está vacío), alta con dos fotos,
 * entrada, venta rechazada, venta válida, recaptura, auditoría, edición y purga
 * en modo informe.
 */
async function escenarioDefinitivo(config: AppConfig): Promise<Check[]> {
  return conContexto(config, 'f10 definitivo', null, async (ctx, checks) => {
    const marca = sufijo();
    const activos = await contar(
      ctx,
      `SELECT count(*)::int AS n
         FROM skus s JOIN productos p ON p.id = s.producto_id
        WHERE s.estado_catalogo = 'ACTIVO' AND p.estado_catalogo = 'ACTIVO'`,
    );

    const foto = fotoPng();
    const inicial = await capturar(ctx, randomUUID(), foto);
    add(
      checks,
      'captura inicial 201',
      inicial.status === 201,
      `status=${inicial.status} decision=${String(inicial.body?.decision)} salida=${String(inicial.body?.salida)}`,
    );
    if (activos === 0) {
      add(
        checks,
        'cold start honesto',
        inicial.body?.decision === 'ALTA_MANUAL' && inicial.body?.motivo === 'cold_start',
        `decision=${String(inicial.body?.decision)} motivo=${String(inicial.body?.motivo)}`,
      );
    } else {
      add(
        checks,
        'cold start honesto',
        true,
        `omitido: dev tiene ${activos} SKU ACTIVO; cold_start se ejerce en base vacía`,
      );
    }

    const fotoA = await subirFoto(ctx, foto);
    const fotoB = await subirFoto(ctx, foto);
    const alta = await api<{
      producto_id?: string;
      sku_id?: string;
      estado_catalogo?: string;
      faltantes?: string[];
    }>(ctx, '/api/v1/productos', {
      json: {
        nombre: `E2E F10 definitivo ${marca}`,
        categoria_nombre: `e2e-f10-${marca}`,
        ubicacion_nombres: [`e2e-bodega-${marca}`],
        foto_ids: [fotoA, fotoB],
        sku: {
          codigo: `E2E-F10-${marca}`,
          atributos: { color: 'rojo' },
          precio: 120,
          costo_referencia: 60,
          color_hex: '#C0392B',
        },
      },
    });
    const productoId = alta.body?.producto_id ?? '';
    const skuId = alta.body?.sku_id ?? '';
    if (productoId) ctx.productoIds.push(productoId);
    if (skuId) ctx.skuIds.push(skuId);
    add(
      checks,
      'alta con dos fotos ACTIVO',
      alta.status === 201 && alta.body?.estado_catalogo === 'ACTIVO' && (alta.body?.faltantes ?? []).length === 0,
      `status=${alta.status} estado=${String(alta.body?.estado_catalogo)} faltantes=${(alta.body?.faltantes ?? []).join(',') || '-'}`,
    );

    const entrada = await api<{ stock?: number }>(ctx, '/api/v1/movimientos', {
      json: {
        sku_id: skuId,
        tipo: 'entrada',
        cantidad: 2,
        client_movimiento_id: `f10-ent-${marca}`,
      },
    });
    add(checks, 'entrada de 2 deja stock 2', entrada.status === 201 && entrada.body?.stock === 2, `status=${entrada.status} stock=${entrada.body?.stock}`);

    const ventaRechazada = await api<{ code?: string }>(ctx, '/api/v1/movimientos', {
      json: {
        sku_id: skuId,
        tipo: 'venta',
        cantidad: 5,
        client_movimiento_id: `f10-venta-mal-${marca}`,
      },
    });
    add(
      checks,
      'venta sin stock responde 409',
      ventaRechazada.status === 409 && ventaRechazada.body?.code === 'STOCK_INSUFICIENTE',
      `status=${ventaRechazada.status} code=${String(ventaRechazada.body?.code)}`,
    );

    const venta = await api<{ stock?: number }>(ctx, '/api/v1/movimientos', {
      json: {
        sku_id: skuId,
        tipo: 'venta',
        cantidad: 1,
        client_movimiento_id: `f10-venta-${marca}`,
      },
    });
    add(checks, 'venta válida deja stock 1', venta.status === 201 && venta.body?.stock === 1, `status=${venta.status} stock=${venta.body?.stock}`);

    // Recaptura con los mismos bytes de la evidencia: la identificación debe
    // volver a ese padre (SKU si el gap alcanza, modelo si no).
    const recaptura = await capturar(ctx, randomUUID(), foto);
    const candidatos = (recaptura.body?.candidatos ?? []) as {
      nivel?: string;
      id?: string;
      producto_id?: string | null;
    }[];
    const acerto = candidatos.some((candidato) => candidato.producto_id === productoId);
    add(
      checks,
      'recaptura reconoce el alta',
      recaptura.status === 201 &&
        recaptura.body?.decision === 'PRODUCTOS' &&
        ['E0_V', 'E0_M'].includes(String(recaptura.body?.salida)) &&
        acerto,
      `salida=${String(recaptura.body?.salida)} motivo=${String(recaptura.body?.motivo)} candidato=${String(candidatos[0]?.nivel)}`,
    );

    const auditoria = await api<{ capturas?: { captura_id?: string; candidatos?: { nivel?: string }[] }[] }>(
      ctx,
      '/api/v1/capturas?limit=20',
    );
    const filas = auditoria.body?.capturas ?? [];
    const propia = filas.find((fila) => fila.captura_id === recaptura.body?.captura_id);
    const niveles = filas.every((fila) =>
      (fila.candidatos ?? []).every((candidato) => typeof candidato.nivel === 'string'),
    );
    add(
      checks,
      'auditoría elevada con Top-12 por nivel',
      auditoria.status === 200 && Boolean(propia) && niveles,
      `status=${auditoria.status} filas=${filas.length} niveles=${niveles ? 'ok' : 'faltan'}`,
    );

    const fichaAntes = await api<{ sku?: { precio?: number | null }; movimientos?: { precio_unitario_momento?: number | null }[] }>(
      ctx,
      `/api/v1/skus/${skuId}`,
    );
    const edicion = await api<{ faltantes?: string[] }>(ctx, `/api/v1/skus/${skuId}`, {
      method: 'PATCH',
      json: { precio: 150, atributos: { color: 'rojo', acabado: 'mate' } },
    });
    const fichaDespues = await api<{
      sku?: { precio?: number | null };
      movimientos?: { precio_unitario_momento?: number | null }[];
    }>(ctx, `/api/v1/skus/${skuId}`);
    const snapshotConservado = (fichaDespues.body?.movimientos ?? []).some(
      (movimiento) => movimiento.precio_unitario_momento === 120,
    );
    add(
      checks,
      'edición ligera con snapshot intacto',
      edicion.status === 200 &&
        fichaAntes.body?.sku?.precio === 120 &&
        fichaDespues.body?.sku?.precio === 150 &&
        snapshotConservado,
      `antes=${fichaAntes.body?.sku?.precio} despues=${fichaDespues.body?.sku?.precio} snapshot120=${snapshotConservado}`,
    );

    const identidad = await api<{ code?: string }>(ctx, `/api/v1/skus/${skuId}`, {
      method: 'PATCH',
      json: { foto_ids: [fotoB] },
    });
    add(
      checks,
      'identidad inmutable en ACTIVO',
      identidad.status === 422 && identidad.body?.code === 'IDENTITY_IMMUTABLE',
      `status=${identidad.status} code=${String(identidad.body?.code)}`,
    );

    const purga = await api<{ modo?: string; errores?: unknown[] }>(ctx, '/api/v1/maintenance/purge', {
      method: 'POST',
      json: { modo: 'informe', limite_tmp: 1 },
    });
    add(
      checks,
      'purga informe elevada sin errores',
      purga.status === 200 && purga.body?.modo === 'informe' && (purga.body?.errores ?? []).length === 0,
      `status=${purga.status} modo=${String(purga.body?.modo)} errores=${(purga.body?.errores ?? []).length}`,
    );
  });
}

/**
 * Aceptación 3: tres altas rápidas de cajas iguales quedan BORRADOR, el merge
 * deja un padre con tres variantes y referencias intactas, la venta en borrador
 * se rechaza y se libera al promover.
 */
async function escenarioVariantes(config: AppConfig): Promise<Check[]> {
  return conContexto(config, 'f10 variantes', null, async (ctx, checks) => {
    const marca = sufijo();
    const foto = fotoPng();
    const productos: string[] = [];
    const skus: string[] = [];

    for (let indice = 0; indice < 3; indice += 1) {
      const fotoId = await subirFoto(ctx, foto);
      const alta = await api<{
        producto_id?: string;
        sku_id?: string;
        estado_catalogo?: string;
        faltantes?: string[];
      }>(ctx, '/api/v1/productos', {
        json: {
          nombre: `E2E F10 caja ${indice + 1} ${marca}`,
          categoria_nombre: `e2e-f10-var-${marca}`,
          foto_ids: [fotoId],
          sku: {
            codigo: `E2E-VAR-${marca}-${indice + 1}`,
            atributos: { caja: 'igual' },
            color_hex: '#2E86C1',
          },
        },
      });
      if (alta.body?.producto_id) {
        productos.push(alta.body.producto_id);
        ctx.productoIds.push(alta.body.producto_id);
      }
      if (alta.body?.sku_id) {
        skus.push(alta.body.sku_id);
        ctx.skuIds.push(alta.body.sku_id);
      }
      add(
        checks,
        `alta rápida ${indice + 1} queda BORRADOR`,
        alta.status === 201 &&
          alta.body?.estado_catalogo === 'BORRADOR' &&
          (alta.body?.faltantes ?? []).length > 0,
        `status=${alta.status} estado=${String(alta.body?.estado_catalogo)} faltantes=${(alta.body?.faltantes ?? []).join(',') || '-'}`,
      );
    }

    if (productos.length !== 3 || skus.length !== 3) {
      add(checks, 'tres altas disponibles', false, `productos=${productos.length} skus=${skus.length}`);
      return;
    }

    const fusion = await api(ctx, `/api/v1/productos/${productos[0]}/merge`, {
      json: { fusionar_ids: [productos[1], productos[2]] },
    });
    const detalle = await api<{
      producto?: { estado_catalogo?: string };
      skus?: { id?: string; estado_catalogo?: string }[];
    }>(ctx, `/api/v1/productos/${productos[0]}`);
    const skusFinales = detalle.body?.skus ?? [];
    const todosBorrador = skusFinales.every((sku) => sku.estado_catalogo === 'BORRADOR');
    add(
      checks,
      'merge deja un padre con tres variantes',
      fusion.status === 200 && detalle.status === 200 && skusFinales.length === 3 && todosBorrador,
      `merge=${fusion.status} skus=${skusFinales.length} borrador=${todosBorrador}`,
    );

    const refs = await ctx.pool.query<{ n: number }>(
      `SELECT count(DISTINCT sku_id)::int AS n
         FROM referencias_visuales
        WHERE sku_id = ANY($1::uuid[]) AND activo`,
      [skus],
    );
    add(
      checks,
      'referencias intactas tras el merge',
      Number(refs.rows[0]?.n ?? -1) === 3,
      `skus con referencia=${refs.rows[0]?.n ?? 'n/d'}`,
    );

    const ventaBorrador = await api<{ code?: string }>(ctx, '/api/v1/movimientos', {
      json: {
        sku_id: skus[1],
        tipo: 'venta',
        cantidad: 1,
        client_movimiento_id: `f10-var-borrador-${marca}`,
      },
    });
    add(
      checks,
      'venta en borrador responde 409',
      ventaBorrador.status === 409 && ventaBorrador.body?.code === 'SKU_NO_ACTIVO',
      `status=${ventaBorrador.status} code=${String(ventaBorrador.body?.code)}`,
    );

    // Completar la primera variante: segunda foto y precio; luego promover.
    const segunda = await subirFoto(ctx, foto);
    const completar = await api<{ faltantes?: string[] }>(ctx, `/api/v1/skus/${skus[0]}`, {
      method: 'PATCH',
      json: { precio: 99, foto_ids: [segunda] },
    });
    add(
      checks,
      'borrador se completa sin faltantes',
      completar.status === 200 && (completar.body?.faltantes ?? []).length === 0,
      `status=${completar.status} faltantes=${(completar.body?.faltantes ?? []).join(',') || '-'}`,
    );

    const promover = await api<{ estado_catalogo?: string; producto_estado?: string }>(
      ctx,
      `/api/v1/skus/${skus[0]}/promover`,
      { method: 'POST' },
    );
    add(
      checks,
      'promover deja la variante ACTIVO',
      promover.status === 200 && promover.body?.estado_catalogo === 'ACTIVO',
      `status=${promover.status} estado=${String(promover.body?.estado_catalogo)} padre=${String(promover.body?.producto_estado)}`,
    );

    const entrada = await api<{ stock?: number }>(ctx, '/api/v1/movimientos', {
      json: {
        sku_id: skus[0],
        tipo: 'entrada',
        cantidad: 1,
        client_movimiento_id: `f10-var-ent-${marca}`,
      },
    });
    const ventaLiberada = await api<{ stock?: number }>(ctx, '/api/v1/movimientos', {
      json: {
        sku_id: skus[0],
        tipo: 'venta',
        cantidad: 1,
        client_movimiento_id: `f10-var-venta-${marca}`,
      },
    });
    add(
      checks,
      'la venta se libera al promover',
      entrada.status === 201 && ventaLiberada.status === 201 && ventaLiberada.body?.stock === 0,
      `entrada=${entrada.status} venta=${ventaLiberada.status} stock=${ventaLiberada.body?.stock}`,
    );

    const refsFinales = await ctx.pool.query<{ n: number }>(
      `SELECT count(DISTINCT sku_id)::int AS n
         FROM referencias_visuales
        WHERE sku_id = ANY($1::uuid[]) AND activo`,
      [skus],
    );
    add(
      checks,
      'referencias intactas tras promover',
      Number(refsFinales.rows[0]?.n ?? -1) === 3,
      `skus con referencia=${refsFinales.rows[0]?.n ?? 'n/d'}`,
    );
  });
}

/**
 * Aceptación 5: tres fotos en un lote de capturas, una rechazada por calidad,
 * progreso por SSE y lote `PARCIAL` con dos `OK` y un `ERROR`; ningún
 * movimiento desde el lote de capturas.
 */
async function escenarioLotes(config: AppConfig): Promise<Check[]> {
  return conContexto(config, 'f10 lotes', 'intermedio', async (ctx, checks) => {
    const marca = sufijo();
    const movimientosAntes = await contar(ctx, 'SELECT count(*)::int AS n FROM movimientos');
    const productosAntes = await contar(ctx, 'SELECT count(*)::int AS n FROM productos');

    const fotoA = await subirFoto(ctx, fotoPng());
    const fotoB = await subirFoto(ctx, fotoPng());
    const fotoMala = await subirFoto(ctx, fotoPlana());

    const items = [
      { client_item_id: `f10-lote-a-${marca}`, payload: { foto_id: fotoA } },
      { client_item_id: `f10-lote-b-${marca}`, payload: { foto_id: fotoB } },
      { client_item_id: `f10-lote-mala-${marca}`, payload: { foto_id: fotoMala } },
    ];
    const crear = await api<{ lote_id?: string; estado?: string; total?: number }>(ctx, '/api/v1/lotes', {
      json: { tipo: 'capturas', client_lote_id: `f10-lote-${marca}`, items },
    });
    const loteId = crear.body?.lote_id ?? '';
    if (loteId) ctx.loteIds.push(loteId);
    add(
      checks,
      'POST /lotes capturas responde 202',
      crear.status === 202 && Boolean(loteId) && crear.body?.total === 3,
      `status=${crear.status} total=${crear.body?.total}`,
    );
    if (!loteId) return;

    const eventos = await leerEventosLote(ctx, loteId);
    const ultimoEvento = eventos[eventos.length - 1];
    add(
      checks,
      'progreso por SSE recibido',
      eventos.length > 0,
      `eventos=${eventos.length} ultimo=${String(ultimoEvento?.estado)}`,
    );

    const lote =
      ultimoEvento && ['COMPLETADO', 'PARCIAL', 'FALLIDO', 'CANCELADO'].includes(ultimoEvento.estado)
        ? ultimoEvento
        : await esperarLote(ctx, loteId);
    add(
      checks,
      'lote termina PARCIAL 2 OK / 1 ERROR',
      lote?.estado === 'PARCIAL' &&
        lote.procesados === 3 &&
        lote.exitosos === 2 &&
        lote.fallidos === 1,
      `estado=${String(lote?.estado)} procesados=${String(lote?.procesados)} ok=${String(lote?.exitosos)} error=${String(lote?.fallidos)}`,
    );

    const detalle = await api<{
      items?: { estado?: string; error_code?: string | null; resultado?: { decision?: string } | null }[];
    }>(ctx, `/api/v1/lotes/${loteId}/items`);
    const filas = detalle.body?.items ?? [];
    const ok = filas.filter((item) => item.estado === 'OK');
    const error = filas.filter((item) => item.estado === 'ERROR');
    add(
      checks,
      'el ítem rechazado es IMAGEN_INVALIDA',
      ok.length === 2 && error.length === 1 && error[0]?.error_code === 'IMAGEN_INVALIDA',
      `ok=${ok.length} error=${error.length} code=${String(error[0]?.error_code)}`,
    );
    add(
      checks,
      'las capturas del lote existen con decisión',
      ok.every((item) => typeof item.resultado?.decision === 'string'),
      `con decisión=${ok.filter((item) => typeof item.resultado?.decision === 'string').length}/${ok.length}`,
    );

    const movimientosDespues = await contar(ctx, 'SELECT count(*)::int AS n FROM movimientos');
    add(
      checks,
      'un lote de capturas no escribe movimientos',
      movimientosAntes === movimientosDespues,
      `antes=${movimientosAntes} despues=${movimientosDespues}`,
    );
    const productosDespues = await contar(ctx, 'SELECT count(*)::int AS n FROM productos');
    add(
      checks,
      'un lote de capturas no crea altas',
      productosAntes === productosDespues,
      `antes=${productosAntes} despues=${productosDespues}`,
    );

    const capturasDelLote = await contar(
      ctx,
      `SELECT count(*)::int AS n
         FROM capturas c
         JOIN lote_items i ON i.id = c.lote_item_id
        WHERE i.lote_id = $1`,
      [loteId],
    );
    add(
      checks,
      'dos capturas quedan ligadas al lote',
      capturasDelLote === 2,
      `capturas=${capturasDelLote}`,
    );
  });
}

/**
 * Aceptación 4 (parte de API): tres reintentos con el mismo `client_*_id`
 * dejan una sola fila por tabla. La parte de navegador (sin red, recarga y
 * reconexión) la corre `e2e/offline-dev.spec.ts`.
 */
async function escenarioOffline(config: AppConfig): Promise<Check[]> {
  return conContexto(config, 'f10 offline', null, async (ctx, checks) => {
    const marca = sufijo();
    const foto = fotoPng();

    const clientCapturaId = `f10-replay-cap-${marca}`;
    const estados: number[] = [];
    let capturaId = '';
    for (let intento = 0; intento < 3; intento += 1) {
      const respuesta = await capturar(ctx, clientCapturaId, foto);
      estados.push(respuesta.status);
      capturaId = respuesta.body?.captura_id ?? capturaId;
    }
    const capturasFila = await contar(
      ctx,
      'SELECT count(*)::int AS n FROM capturas WHERE client_captura_id = $1',
      [clientCapturaId],
    );
    add(
      checks,
      'tres reintentos dejan una captura',
      estados.every((estado) => estado === 201) && capturasFila === 1,
      `status=${estados.join('/')} filas=${capturasFila} captura=${capturaId ? 'si' : 'no'}`,
    );

    // Un SKU ACTIVO completo para probar la idempotencia del libro.
    const fotoA = await subirFoto(ctx, foto);
    const fotoB = await subirFoto(ctx, foto);
    const alta = await api<{ producto_id?: string; sku_id?: string; estado_catalogo?: string }>(
      ctx,
      '/api/v1/productos',
      {
        json: {
          nombre: `E2E F10 replay ${marca}`,
          categoria_nombre: `e2e-f10-off-${marca}`,
          foto_ids: [fotoA, fotoB],
          sku: {
            codigo: `E2E-OFF-${marca}`,
            atributos: { color: 'verde' },
            precio: 40,
            costo_referencia: 20,
            color_hex: '#117864',
          },
        },
      },
    );
    if (alta.body?.producto_id) ctx.productoIds.push(alta.body.producto_id);
    if (alta.body?.sku_id) ctx.skuIds.push(alta.body.sku_id);

    const clientMovimientoId = `f10-replay-mov-${marca}`;
    const estadosMovimiento: number[] = [];
    let stockFinal = -1;
    for (let intento = 0; intento < 3; intento += 1) {
      const respuesta = await api<{ stock?: number }>(ctx, '/api/v1/movimientos', {
        json: {
          sku_id: alta.body?.sku_id,
          tipo: 'entrada',
          cantidad: 1,
          client_movimiento_id: clientMovimientoId,
        },
      });
      estadosMovimiento.push(respuesta.status);
      stockFinal = respuesta.body?.stock ?? stockFinal;
    }
    const movimientosFila = await contar(
      ctx,
      'SELECT count(*)::int AS n FROM movimientos WHERE client_movimiento_id = $1',
      [clientMovimientoId],
    );
    add(
      checks,
      'tres reintentos dejan un movimiento',
      estadosMovimiento[0] === 201 &&
        estadosMovimiento.slice(1).every((estado) => estado === 200) &&
        movimientosFila === 1 &&
        stockFinal === 1,
      `status=${estadosMovimiento.join('/')} filas=${movimientosFila} stock=${stockFinal}`,
    );
  });
}

const EJECUTORES: Record<Escenario, (config: AppConfig) => Promise<Check[]>> = {
  definitivo: escenarioDefinitivo,
  variantes: escenarioVariantes,
  lotes: escenarioLotes,
  offline: escenarioOffline,
};

function escenariosElegidos(): Escenario[] {
  const pedidos = process.argv
    .filter((argumento) => argumento.startsWith('--escenario='))
    .map((argumento) => argumento.slice('--escenario='.length) as Escenario);
  if (pedidos.length === 0) return [...ESCENARIOS];
  for (const pedido of pedidos) {
    if (!ESCENARIOS.includes(pedido)) {
      throw new Error(`escenario desconocido: ${pedido} (usa ${ESCENARIOS.join(', ')})`);
    }
  }
  return [...new Set(pedidos)];
}

async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();
  validarDestinoDev(config);
  const elegidos = escenariosElegidos();
  console.log(
    `F10 e2e contra ${origenDev()} (Neon dev): ${elegidos.join(', ')}`,
  );

  const todos: Check[] = [];
  for (const escenario of elegidos) {
    console.log(`\n--- ${escenario} ---`);
    const checks = await EJECUTORES[escenario](config);
    await guardarReporte(escenario, checks);
    todos.push(...checks);
  }

  const fallos = todos.filter((check) => !check.ok);
  console.log(`\nF10 e2e: ${todos.length} comprobaciones, ${fallos.length} fallo(s).`);
  if (fallos.length > 0) {
    console.error(`F10 e2e: fallaron ${fallos.map((check) => check.nombre).join(', ')}`);
    process.exitCode = 1;
    return;
  }
  console.log('F10 e2e: veredicto OK dentro de dev (Neon dev, R2 dev/, Worker y vision real).');
}

main()
  .catch((error: unknown) => {
    console.error(
      'F10 e2e: error',
      redactSecrets(error instanceof Error ? error.message : String(error)),
    );
    process.exitCode = 1;
  })
  .finally(() => {
    // Undici puede retener el proceso por conexiones keep-alive del SSE y del
    // fetch; el veredicto ya se imprimió y el pool está cerrado.
    setTimeout(() => process.exit(process.exitCode ?? 0), 250);
  });
