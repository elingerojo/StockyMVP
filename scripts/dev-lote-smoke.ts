/**
 * Smoke writable de F6.5 contra `dev`: enrola un aparato temporal, sube una
 * foto, encola un lote de capturas y espera a que el worker real lo resuelva.
 *
 * Escribe solo en `dev`: la invitacion y la sesion se revocan al final; la
 * captura y el lote quedan como auditoria. Nunca apunta a produccion.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { fotoPng } from '../e2e/soporte';

process.loadEnvFile?.('.env');

const ORIGEN = process.env.E2E_ORIGIN ?? 'https://stocky.elingerojo.workers.dev';
const DATABASE_URL = process.env.DATABASE_URL;

if (process.env.NODE_ENV === 'production') {
  console.error('smoke:lote: se niega a correr con NODE_ENV=production.');
  process.exit(1);
}
if (!DATABASE_URL || !DATABASE_URL.includes('neon.tech')) {
  console.error('smoke:lote: falta DATABASE_URL de Neon `dev`.');
  process.exit(1);
}

const etiqueta = `smoke lote ${new Date().toISOString()}`;
const token = randomBytes(32).toString('base64url');
const tokenHash = createHash('sha256').update(token).digest('hex');
const pool = new Pool({ connectionString: DATABASE_URL });

interface LoteEstadoRemoto {
  estado: string;
  exitosos: number;
  fallidos: number;
}

function dormir(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Sin timeout, un fetch colgado deja el smoke esperando indefinidamente. */
function pedir(url: string, init: RequestInit): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
}

async function main(): Promise<void> {
  await pool.query(
    `INSERT INTO invitaciones (token_hash, etiqueta, expira_en)
     VALUES ($1, $2, now() + interval '1 hour')`,
    [tokenHash, etiqueta],
  );
  console.log(`smoke:lote: invitacion creada para "${etiqueta}" en ${ORIGEN}`);

  const enrolar = await pedir(`${ORIGEN}/api/v1/auth/enrolar`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token, etiqueta }),
  });
  if (enrolar.status !== 201) {
    throw new Error(`enrolar ${enrolar.status}: ${await enrolar.text()}`);
  }
  const setCookie = enrolar.headers.getSetCookie?.() ?? [];
  const cookie = (setCookie[0] ?? enrolar.headers.get('set-cookie') ?? '').split(';')[0];
  if (!cookie.startsWith('__Host-sesion=')) throw new Error('sin cookie de sesion');

  const foto = fotoPng();
  const form = new FormData();
  form.append(
    'photo',
    new Blob([new Uint8Array(foto.buffer)], { type: foto.mimeType }),
    foto.name,
  );
  const subida = await pedir(`${ORIGEN}/api/v1/fotos`, {
    method: 'POST',
    headers: { cookie },
    body: form,
  });
  if (subida.status !== 201) throw new Error(`fotos ${subida.status}: ${await subida.text()}`);
  const { foto_id: fotoId } = (await subida.json()) as { foto_id: string };

  const clientItemId = randomUUID();
  const crear = await pedir(`${ORIGEN}/api/v1/lotes`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      tipo: 'capturas',
      client_lote_id: `smoke-${Date.now()}`,
      items: [{ client_item_id: clientItemId, payload: { foto_id: fotoId } }],
    }),
  });
  const creado = (await crear.json()) as { lote_id?: string; estado?: string; total?: number };
  if (crear.status !== 202 || !creado.lote_id) {
    throw new Error(`lotes ${crear.status}: ${JSON.stringify(creado)}`);
  }
  console.log(`smoke:lote: 202 lote=${creado.lote_id} total=${creado.total}`);

  let lote: LoteEstadoRemoto | null = null;
  const limite = Date.now() + 240_000;
  while (Date.now() < limite) {
    await dormir(3_000);
    const respuesta = await pedir(`${ORIGEN}/api/v1/lotes/${creado.lote_id}`, {
      headers: { cookie },
    });
    if (respuesta.status !== 200) continue;
    lote = ((await respuesta.json()) as { lote: LoteEstadoRemoto }).lote;
    if (!lote) continue;
    if (['COMPLETADO', 'PARCIAL', 'FALLIDO', 'CANCELADO'].includes(lote.estado)) break;
  }

  const items = await pedir(`${ORIGEN}/api/v1/lotes/${creado.lote_id}/items`, {
    headers: { cookie },
  });
  const detalle = (await items.json()) as {
    items: { estado: string; error_code: string | null; resultado: { salida?: string } | null }[];
  };
  const item = detalle.items[0];
  console.log(
    `smoke:lote: estado=${lote?.estado} exitosos=${lote?.exitosos} fallidos=${lote?.fallidos}` +
      ` item=${item?.estado} error=${item?.error_code ?? '-'} salida=${item?.resultado?.salida ?? '-'}`,
  );

  if (lote?.estado !== 'COMPLETADO' || item?.estado !== 'OK') {
    throw new Error('el worker no dejo el lote COMPLETADO con su captura');
  }
  console.log('smoke:lote: OK, el worker real proceso la captura del lote.');
}

let codigo = 1;
try {
  await main();
  codigo = 0;
} catch (error) {
  console.error(`smoke:lote: ${(error as Error).message}`);
} finally {
  try {
    const sesiones = await pool.query(
      `UPDATE sesiones_dispositivos
          SET revocada_en = now()
        WHERE etiqueta = $1 AND revocada_en IS NULL
        RETURNING id`,
      [etiqueta],
    );
    await pool.query('DELETE FROM invitaciones WHERE etiqueta = $1', [etiqueta]);
    console.log(`smoke:lote: sesiones revocadas: ${sesiones.rowCount}; invitacion borrada.`);
  } finally {
    await pool.end();
  }
}
process.exitCode = codigo;
