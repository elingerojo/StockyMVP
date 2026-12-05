/**
 * Arnés común de los e2e y la demo de F10 contra `dev`.
 *
 * Todo el tráfico va por el Worker de Cloudflare (`E2E_ORIGIN`), así que el
 * pass-through de `/api` y la cookie `__Host-sesion` se ejercen de verdad. La
 * elevación se escribe directamente en la fila de la sesión, igual que en
 * `smoke:f7`, porque el `ADMIN_PIN` de `dev` no vive en esta máquina.
 *
 * El token de invitación nunca se imprime y cada contexto se limpia al final:
 * la limpieza borra solo las filas que el propio escenario creó.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { AppConfig } from '../backend/src/config';
import { createPool } from '../backend/src/db';
import { createObjectStorage } from '../backend/src/storage';

export interface FotoBytes {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

export interface DevSesion {
  cookie: string;
  sesionId: string;
  etiqueta: string;
  /** Valor de `x-session-id`; viaja en cada petición para el preset. */
  presetId: string;
}

export interface DevContexto {
  pool: Pool;
  config: AppConfig;
  origen: string;
  sesion: DevSesion;
  productoIds: string[];
  skuIds: string[];
  fotoIds: string[];
  capturaIds: string[];
  loteIds: string[];
}

export interface RespuestaApi<T = Record<string, unknown>> {
  status: number;
  body: T | null;
  headers: Headers;
}

interface OpcionesApi {
  method?: string;
  json?: unknown;
  form?: FormData;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

// La vision real puede tardar varios segundos por foto; un alta con dos
// imágenes y el arranque en frío del servicio caben en este margen.
const TIMEOUT_MS = 120_000;

function desdeEnv(nombre: string): string | undefined {
  const valor = process.env[nombre];
  return valor && valor.trim() !== '' ? valor.trim() : undefined;
}

/**
 * Solo `E2E_ORIGIN` o el Worker de `dev` por defecto. `API_ORIGIN` se usa para
 * el smoke de producción y **no** se reutiliza aquí: un `.env` de smoke no debe
 * convertir el e2e de `dev` en una escritura contra producción.
 */
export function origenDev(): string {
  return desdeEnv('E2E_ORIGIN') ?? 'https://stocky.elingerojo.workers.dev';
}

/** Falla rápido si el destino no es `dev`. */
export function validarDestinoDev(config: AppConfig): void {
  if (config.nodeEnv === 'production') {
    throw new Error('F10: se niega a correr con NODE_ENV=production.');
  }
  if (!config.databaseUrl || !config.databaseUrl.includes('neon.tech')) {
    throw new Error('F10: falta DATABASE_URL de Neon `dev`.');
  }
}

function timeout(ms: number): AbortSignal {
  return AbortSignal.timeout(ms);
}

export async function api<T = Record<string, unknown>>(
  ctx: DevContexto,
  ruta: string,
  opciones: OpcionesApi = {},
): Promise<RespuestaApi<T>> {
  const headers: Record<string, string> = {
    cookie: ctx.sesion.cookie,
    'x-session-id': ctx.sesion.presetId,
    ...(opciones.headers ?? {}),
  };
  let body: RequestInit['body'];
  if (opciones.form) {
    body = opciones.form;
  } else if (opciones.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(opciones.json);
  }
  const respuesta = await fetch(`${ctx.origen}${ruta}`, {
    method: opciones.method ?? (body ? 'POST' : 'GET'),
    headers,
    body,
    signal: timeout(opciones.timeoutMs ?? TIMEOUT_MS),
  });
  const texto = await respuesta.text();
  let parsed: T | null = null;
  if (texto) {
    try {
      parsed = JSON.parse(texto) as T;
    } catch {
      parsed = null;
    }
  }
  return { status: respuesta.status, body: parsed, headers: respuesta.headers };
}

export async function enrolarDev(
  pool: Pool,
  origen: string,
  etiqueta: string,
): Promise<DevSesion> {
  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');
  await pool.query(
    `INSERT INTO invitaciones (token_hash, etiqueta, expira_en)
     VALUES ($1, $2, now() + interval '1 hour')`,
    [tokenHash, etiqueta],
  );

  const respuesta = await fetch(`${origen}/api/v1/auth/enrolar`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token, etiqueta }),
    signal: timeout(TIMEOUT_MS),
  });
  const setCookie = respuesta.headers.getSetCookie?.() ?? [];
  const cookie = (setCookie[0] ?? respuesta.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  if (respuesta.status !== 201 || !cookie.startsWith('__Host-sesion=')) {
    throw new Error(`F10: enrolamiento falló (${respuesta.status}).`);
  }
  const cuerpo = (await respuesta.json().catch(() => ({}))) as Record<string, unknown>;
  if (JSON.stringify(cuerpo).includes(token)) {
    throw new Error('F10: la respuesta de enrolamiento contiene el token.');
  }

  const sesion = await pool.query<{ id: string }>(
    `SELECT id FROM sesiones_dispositivos
      WHERE etiqueta = $1 AND revocada_en IS NULL
      ORDER BY creada_en DESC LIMIT 1`,
    [etiqueta],
  );
  const sesionId = sesion.rows[0]?.id;
  if (!sesionId) throw new Error('F10: no se creó la sesión de dispositivo.');

  return { cookie, sesionId, etiqueta, presetId: randomUUID() };
}

export async function elevarDev(pool: Pool, sesionId: string): Promise<void> {
  await pool.query(
    `UPDATE sesiones_dispositivos
        SET elevada_hasta = now() + interval '15 minutes'
      WHERE id = $1`,
    [sesionId],
  );
}

export async function abrirContexto(
  config: AppConfig,
  nombre: string,
  preset: 'principiante' | 'intermedio' | 'avanzado' | null = null,
): Promise<DevContexto> {
  validarDestinoDev(config);
  const origen = origenDev();
  const pool = createPool(config.databaseUrl as string);
  const etiqueta = `${nombre} ${new Date().toISOString()}`.slice(0, 80);
  try {
    const sesion = await enrolarDev(pool, origen, etiqueta);
    const ctx: DevContexto = {
      pool,
      config,
      origen,
      sesion,
      productoIds: [],
      skuIds: [],
      fotoIds: [],
      capturaIds: [],
      loteIds: [],
    };
    await elevarDev(pool, sesion.sesionId);
    if (preset) {
      const resultado = await api(ctx, '/api/v1/experience/preset', {
        method: 'PUT',
        json: { nivel: preset },
      });
      if (resultado.status !== 200) {
        throw new Error(`F10: no se pudo fijar el preset ${preset} (${resultado.status}).`);
      }
    }
    return ctx;
  } catch (error) {
    await pool.query(
      `UPDATE sesiones_dispositivos SET revocada_en = now()
        WHERE etiqueta = $1 AND revocada_en IS NULL`,
      [etiqueta],
    ).catch(() => undefined);
    await pool.query('DELETE FROM invitaciones WHERE etiqueta = $1', [etiqueta]).catch(() => undefined);
    await pool.end();
    throw error;
  }
}

export async function subirFoto(ctx: DevContexto, foto: FotoBytes): Promise<string> {
  const form = new FormData();
  form.append('photo', new Blob([new Uint8Array(foto.buffer)], { type: foto.mimeType }), foto.name);
  const respuesta = await api<{ foto_id?: string }>(ctx, '/api/v1/fotos', { form });
  if (respuesta.status !== 201 || !respuesta.body?.foto_id) {
    throw new Error(`F10: POST /fotos respondió ${respuesta.status}.`);
  }
  ctx.fotoIds.push(respuesta.body.foto_id);
  return respuesta.body.foto_id;
}

export async function capturar(
  ctx: DevContexto,
  clientCapturaId: string,
  foto: FotoBytes,
  categoriaId?: string,
): Promise<RespuestaApi<{ captura_id?: string; decision?: string; motivo?: string; salida?: string; candidatos?: unknown[] }>> {
  const form = new FormData();
  form.append('photo', new Blob([new Uint8Array(foto.buffer)], { type: foto.mimeType }), foto.name);
  form.append('client_captura_id', clientCapturaId);
  if (categoriaId) form.append('categoria_id', categoriaId);
  const respuesta = await api<{ captura_id?: string }>(ctx, '/api/v1/capturas', {
    form,
    timeoutMs: 180_000,
  });
  if (respuesta.body?.captura_id) ctx.capturaIds.push(respuesta.body.captura_id);
  return respuesta as RespuestaApi<{
    captura_id?: string;
    decision?: string;
    motivo?: string;
    salida?: string;
    candidatos?: unknown[];
  }>;
}

export async function esperarLote(
  ctx: DevContexto,
  loteId: string,
  timeoutMs = 240_000,
): Promise<{ estado: string; exitosos: number; fallidos: number; procesados: number } | null> {
  const limite = Date.now() + timeoutMs;
  let ultimo: { estado: string; exitosos: number; fallidos: number; procesados: number } | null = null;
  while (Date.now() < limite) {
    const respuesta = await api<{
      lote?: { estado: string; exitosos: number; fallidos: number; procesados: number };
    }>(ctx, `/api/v1/lotes/${loteId}`);
    if (respuesta.status === 200 && respuesta.body?.lote) {
      ultimo = respuesta.body.lote;
      if (['COMPLETADO', 'PARCIAL', 'FALLIDO', 'CANCELADO'].includes(ultimo.estado)) return ultimo;
    }
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
  return ultimo;
}

export interface EventoLote {
  lote_id: string;
  estado: string;
  total: number;
  procesados: number;
  exitosos: number;
  fallidos: number;
}

/**
 * Lee `GET /lotes/:id/eventos` con la cookie de sesión. Devuelve los eventos
 * recibidos y termina cuando el lote llega a un estado terminal o vence la
 * ventana de SSE. Si el stream se corta o el borde lo bufferiza, el llamador
 * cae a `GET /lotes/:id`, que D12 declara como respaldo.
 *
 * La ventana es corta a propósito: el latido mantiene el stream abierto aunque
 * no haya progreso, así que una espera larga no distingue "lento" de "sin
 * eventos".
 */
export async function leerEventosLote(
  ctx: DevContexto,
  loteId: string,
  timeoutMs = 45_000,
): Promise<EventoLote[]> {
  const controlador = new AbortController();
  const temporizador = setTimeout(() => controlador.abort(), timeoutMs);
  // Si el stream no entrega nada en 20 s se corta y el llamador cae a polling.
  // Sin esto un borde que bufferiza deja el proceso colgado hasta el timeout.
  let ultimoDato = Date.now();
  const vigilante = setInterval(() => {
    if (Date.now() - ultimoDato > 20_000) controlador.abort();
  }, 5_000);
  const eventos: EventoLote[] = [];
  let lector: ReadableStreamDefaultReader<Uint8Array> | null = null;
  try {
    const respuesta = await fetch(`${ctx.origen}/api/v1/lotes/${loteId}/eventos`, {
      headers: {
        cookie: ctx.sesion.cookie,
        'x-session-id': ctx.sesion.presetId,
        accept: 'text/event-stream',
      },
      signal: controlador.signal,
    });
    if (respuesta.status !== 200 || !respuesta.body) return eventos;
    lector = respuesta.body.getReader();
    const decodificador = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await lector.read();
      if (done) break;
      ultimoDato = Date.now();
      buffer += decodificador.decode(value, { stream: true });
      let corte = buffer.indexOf('\n\n');
      while (corte >= 0) {
        const bloque = buffer.slice(0, corte);
        buffer = buffer.slice(corte + 2);
        for (const linea of bloque.split('\n')) {
          if (!linea.startsWith('data:')) continue;
          try {
            eventos.push(JSON.parse(linea.slice(5).trim()) as EventoLote);
          } catch {
            // Un latido (`: latido`) o una línea parcial no es un evento.
          }
        }
        const ultimo = eventos[eventos.length - 1];
        if (ultimo && ['COMPLETADO', 'PARCIAL', 'FALLIDO', 'CANCELADO'].includes(ultimo.estado)) {
          return eventos;
        }
        corte = buffer.indexOf('\n\n');
      }
    }
  } catch (error) {
    if (!(error instanceof Error) || error.name !== 'AbortError') throw error;
  } finally {
    clearTimeout(temporizador);
    clearInterval(vigilante);
    controlador.abort();
    // `cancel()` sobre una respuesta abortada de undici puede no resolverse;
    // se dispara y se ignora para que el llamador caiga a polling y limpie.
    void lector?.cancel().catch(() => undefined);
  }
  return eventos;
}

/** Cierra la sesión y la invitación sin borrar los datos del escenario. */
export async function cerrarSesion(ctx: DevContexto): Promise<void> {
  await ctx.pool
    .query(
      `UPDATE sesiones_dispositivos SET revocada_en = now()
        WHERE etiqueta = $1 AND revocada_en IS NULL`,
      [ctx.sesion.etiqueta],
    )
    .catch(() => undefined);
  await ctx.pool
    .query('DELETE FROM invitaciones WHERE etiqueta = $1', [ctx.sesion.etiqueta])
    .catch(() => undefined);
  await ctx.pool.end().catch(() => undefined);
}

export interface LimpiezaContexto {
  errores: string[];
  objetos: number;
  /**
   * `true` cuando no se borraron filas para no dejar objetos huérfanos: sin
   * credenciales R2 live no es posible retirar el objeto de `catalogo/`, y el
   * barrido de retención nunca mira esa estantería (D33). En ese caso se
   * conserva la evidencia completa y solo se revoca la sesión.
   */
  conservados: boolean;
}

/**
 * Limpia solo lo que el contexto creó. Los objetos de R2 se borran cuando hay
 * credenciales live; sin ellas se conservan las filas para no dejar objetos
 * huérfanos en `catalogo/`.
 */
export async function limpiarContexto(ctx: DevContexto): Promise<LimpiezaContexto> {
  if (ctx.config.r2Mode !== 'live') {
    await cerrarSesion(ctx);
    return { errores: [], objetos: 0, conservados: true };
  }

  const errores: string[] = [];
  let objetos = 0;

  const ejecutar = async (texto: string, valores: unknown[]): Promise<void> => {
    try {
      await ctx.pool.query(texto, valores);
    } catch (error) {
      errores.push(error instanceof Error ? error.message : String(error));
    }
  };

  if (ctx.fotoIds.length > 0) {
    try {
      const claves = await ctx.pool.query<{ bucket_key: string }>(
        'SELECT bucket_key FROM fotos WHERE id = ANY($1::uuid[])',
        [ctx.fotoIds],
      );
      const storage = createObjectStorage(ctx.config);
      for (const fila of claves.rows) {
        await storage.delete(fila.bucket_key).then(
          () => {
            objetos += 1;
          },
          () => undefined,
        );
      }
    } catch {
      // La limpieza de objetos es best-effort; el barrido de tmp/ es la red.
    }
  }

  if (ctx.capturaIds.length > 0) {
    await ejecutar('DELETE FROM captura_feedback WHERE captura_id = ANY($1::uuid[])', [ctx.capturaIds]);
    await ejecutar('DELETE FROM captura_drilldowns WHERE captura_id = ANY($1::uuid[])', [ctx.capturaIds]);
    await ejecutar('DELETE FROM capturas WHERE id = ANY($1::uuid[])', [ctx.capturaIds]);
  }
  if (ctx.loteIds.length > 0) {
    await ejecutar('DELETE FROM lotes WHERE id = ANY($1::uuid[])', [ctx.loteIds]);
  }
  if (ctx.skuIds.length > 0) {
    await ejecutar('DELETE FROM movimientos WHERE sku_id = ANY($1::uuid[])', [ctx.skuIds]);
  }
  if (ctx.fotoIds.length > 0) {
    await ejecutar('DELETE FROM ubicacion_fotos WHERE foto_id = ANY($1::uuid[])', [ctx.fotoIds]);
  }
  if (ctx.skuIds.length > 0 || ctx.productoIds.length > 0) {
    await ejecutar(
      `DELETE FROM referencias_visuales
        WHERE sku_id = ANY($1::uuid[]) OR producto_id = ANY($2::uuid[])`,
      [ctx.skuIds, ctx.productoIds],
    );
  }
  if (ctx.fotoIds.length > 0) {
    await ejecutar('DELETE FROM fotos WHERE id = ANY($1::uuid[])', [ctx.fotoIds]);
  }
  if (ctx.skuIds.length > 0) {
    await ejecutar('DELETE FROM skus WHERE id = ANY($1::uuid[])', [ctx.skuIds]);
  }
  if (ctx.productoIds.length > 0) {
    await ejecutar('DELETE FROM productos WHERE id = ANY($1::uuid[])', [ctx.productoIds]);
  }

  await ejecutar(
    `UPDATE sesiones_dispositivos SET revocada_en = now()
      WHERE etiqueta = $1 AND revocada_en IS NULL`,
    [ctx.sesion.etiqueta],
  );
  await ejecutar('DELETE FROM invitaciones WHERE etiqueta = $1', [ctx.sesion.etiqueta]);
  await ctx.pool.end().catch(() => undefined);

  return { errores, objetos, conservados: false };
}
