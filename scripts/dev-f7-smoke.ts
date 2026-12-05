import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { loadDotEnv, redactSecrets } from '../backend/src/env-load';
import { loadConfig } from '../backend/src/config';
import { createPool } from '../backend/src/db';
import { createObjectStorage, shelfKey } from '../backend/src/storage';
import { revisarHuerfanosTmp, runPurge } from '../backend/src/maintenance/purge';

/**
 * smoke:f7 — pruebas live contra `dev` de la fase de auditoría y purga.
 *
 * Solo escribe lo que necesita y lo limpia: una invitación de un solo uso, la
 * sesión que la canjea, la elevación temporal de esa misma sesión y dos objetos
 * de prueba bajo un prefijo aislado `dev/f7-smoke-<uuid>/`. Nunca toca
 * producción, nunca imprime tokens y se niega a correr si `R2_PREFIX` no es
 * `dev/`.
 *
 * Qué prueba:
 * 1. Salud por la API de Railway y por el Worker (incluye `/health/model-pair`).
 * 2. `POST /maintenance/purge` sin elevación responde 403 y con elevación
 *    responde 200 en modo informe, a través del Worker.
 * 3. `GET /capturas?pendientes=1` elevado responde 200 con el contrato nuevo.
 * 4. El barrido completo en modo informe no tiene candidatos y el `apply` es un
 *    no-op sin errores.
 * 5. La revisión de huérfanos borra un objeto `tmp/` aislado y no toca su par
 *    en `catalogo/`.
 */

const WORKER_ORIGIN = process.env.F7_WORKER_ORIGIN ?? 'https://stocky.elingerojo.workers.dev';
const API_ORIGIN = process.env.F7_API_ORIGIN ?? 'https://stockybackend-dev.up.railway.app';
const TIMEOUT_MS = 40_000;

interface Check {
  nombre: string;
  ok: boolean;
  detalle: string;
}

function add(checks: Check[], nombre: string, ok: boolean, detalle: string): boolean {
  checks.push({ nombre, ok, detalle });
  console.log(`${ok ? 'OK  ' : 'FALLA'} ${nombre.padEnd(38)} ${detalle}`);
  return ok;
}

async function getJson(origin: string, path: string): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const response = await fetch(`${origin}${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: response.status, body };
}

function cookieFrom(response: Response): string {
  const headers = response.headers as unknown as { getSetCookie?: () => string[] };
  const list = headers.getSetCookie?.() ?? [];
  const raw = list[0] ?? response.headers.get('set-cookie') ?? '';
  return raw.split(';')[0] ?? '';
}

async function httpJson(
  origin: string,
  path: string,
  options: { method?: string; cookie?: string; body?: unknown } = {},
): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const response = await fetch(`${origin}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.cookie ? { cookie: options.cookie } : {}),
      ...(options.body ? { 'content-type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: response.status, body };
}

async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();
  const checks: Check[] = [];

  if (config.nodeEnv === 'production') {
    throw new Error('smoke:f7: se niega a correr con NODE_ENV=production.');
  }
  if (!config.databaseUrl || !config.databaseUrl.includes('neon.tech')) {
    throw new Error('smoke:f7: falta DATABASE_URL de Neon `dev`.');
  }
  if (config.r2Mode !== 'live' || config.r2Prefix !== 'dev/') {
    throw new Error('smoke:f7: se exige R2_MODE=live y R2_PREFIX=dev/.');
  }

  const pool: Pool = createPool(config.databaseUrl);
  const etiqueta = `f7 smoke ${new Date().toISOString()}`;
  let sesionId: string | null = null;

  try {
    // 1. Salud por Railway y por el Worker.
    for (const [origin, prefijo] of [
      [API_ORIGIN, 'api'],
      [WORKER_ORIGIN, 'worker'],
    ] as const) {
      const health = await getJson(origin, '/health');
      add(checks, `${prefijo} /health`, health.status === 200, `${health.status} revision=${String(health.body?.revision ?? 'n/d')}`);
      const db = await getJson(origin, '/health/db');
      add(checks, `${prefijo} /health/db`, db.status === 200 && db.body?.status === 'ok', `${db.status} estado=${String(db.body?.status ?? 'n/d')}`);
      const vision = await getJson(origin, '/health/vision');
      add(
        checks,
        `${prefijo} /health/vision`,
        vision.status === 200 && vision.body?.reachable === true,
        `${vision.status} enlace=${vision.body?.reachable === true ? 'ok' : 'roto'}`,
      );
      const pair = await getJson(origin, '/health/model-pair');
      add(checks, `${prefijo} /health/model-pair`, pair.status === 200 && pair.body?.status === 'ok', `${pair.status} estado=${String(pair.body?.status ?? 'n/d')}`);
    }

    // 2. Sesión temporal: invitación directa en Neon `dev`, sin PIN en claro.
    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    await pool.query(
      `INSERT INTO invitaciones (token_hash, etiqueta, expira_en)
       VALUES ($1, $2, now() + interval '1 hour')`,
      [tokenHash, etiqueta],
    );

    const enrolar = await fetch(`${WORKER_ORIGIN}/api/v1/auth/enrolar`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token, etiqueta }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const cookie = cookieFrom(enrolar);
    const enrolado = await enrolar.json().catch(() => null);
    add(checks, 'POST /auth/enrolar (Worker)', enrolar.status === 201 && cookie.startsWith('__Host-sesion='), `${enrolar.status}`);

    const sesion = await pool.query<{ id: string }>(
      `SELECT id FROM sesiones_dispositivos
        WHERE etiqueta = $1 AND revocada_en IS NULL
        ORDER BY creada_en DESC LIMIT 1`,
      [etiqueta],
    );
    sesionId = sesion.rows[0]?.id ?? null;
    add(checks, 'sesion de dispositivo creada', Boolean(sesionId), sesionId ? 'fila presente' : 'sin fila');

    // 3. La ruta existe y falla cerrado sin elevación.
    const sinElevar = await httpJson(WORKER_ORIGIN, '/api/v1/maintenance/purge', {
      method: 'POST',
      cookie,
      body: { modo: 'informe' },
    });
    add(
      checks,
      'purge sin elevacion responde 403',
      sinElevar.status === 403 && sinElevar.body?.code === 'ELEVACION_REQUERIDA',
      `${sinElevar.status} code=${String(sinElevar.body?.code ?? 'n/d')}`,
    );

    // La elevación se escribe en la misma fila de sesión; el PIN de `dev` no
    // vive en esta máquina y no se necesita para probar la superficie.
    if (sesionId) {
      await pool.query(
        `UPDATE sesiones_dispositivos
            SET elevada_hasta = now() + interval '15 minutes'
          WHERE id = $1`,
        [sesionId],
      );
    }

    const informe = await httpJson(WORKER_ORIGIN, '/api/v1/maintenance/purge', {
      method: 'POST',
      cookie,
      body: { modo: 'informe', limite_tmp: 1 },
    });
    add(
      checks,
      'purge informe elevado responde 200',
      informe.status === 200 && informe.body?.modo === 'informe' && informe.body?.sin_base === false,
      `${informe.status} modo=${String(informe.body?.modo ?? 'n/d')} sin_base=${String(informe.body?.sin_base ?? 'n/d')}`,
    );
    add(
      checks,
      'purge informe sin errores',
      Array.isArray(informe.body?.errores) && (informe.body?.errores as unknown[]).length === 0,
      `errores=${String((informe.body?.errores as unknown[] | undefined)?.length ?? 'n/d')}`,
    );

    // 4. Auditoría y pendientes a través del Worker.
    const pendientes = await httpJson(WORKER_ORIGIN, '/api/v1/capturas?pendientes=1', { cookie });
    add(
      checks,
      'GET /capturas?pendientes=1',
      pendientes.status === 200 && Array.isArray(pendientes.body?.capturas),
      `${pendientes.status} filas=${String((pendientes.body?.capturas as unknown[] | undefined)?.length ?? 'n/d')}`,
    );

    // 5. Barrido real. Si hay candidatos, el smoke NO aplica: borrar evidencia
    // real es trabajo de la ventana programada, no de una prueba.
    const storage = createObjectStorage(config);
    const dry = await runPurge(pool, storage, config, {
      apply: false,
      incluirHuerfanos: false,
    });
    const sinCandidatos =
      dry.ciclo.agotados === 0 &&
      dry.ciclo.purgados === 0 &&
      dry.lotes_borrados === 0 &&
      dry.tmp.candidatas === 0;
    console.log(
      `INFO  barrido informe de dev        agotados=${dry.ciclo.agotados} purgados=${dry.ciclo.purgados} lotes=${dry.lotes_borrados} tmp=${dry.tmp.candidatas}`,
    );

    if (sinCandidatos) {
      const applied = await runPurge(pool, storage, config, { apply: true });
      add(
        checks,
        'barrido apply de dev sin errores',
        applied.errores.length === 0,
        `errores=${applied.errores.length}`,
      );
    } else {
      console.log(
        'INFO  barrido apply omitido         hay candidatos reales; se dejan a la ventana programada',
      );
    }

    // 6. Huérfanos con un prefijo aislado: no toca la evidencia real.
    const prefijoPrueba = `dev/f7-smoke-${randomUUID().slice(0, 8)}/`;
    const testConfig = { ...config, r2Prefix: prefijoPrueba };
    const testStorage = createObjectStorage(testConfig);
    const testId = randomUUID();
    const tmpKey = shelfKey(prefijoPrueba, 'tmp', testId);
    const catalogoKey = shelfKey(prefijoPrueba, 'catalogo', testId);
    await testStorage.put(tmpKey, Buffer.from('f7-orphan', 'utf8'), 'text/plain');
    await testStorage.put(catalogoKey, Buffer.from('f7-catalogo', 'utf8'), 'text/plain');

    const huerfanos = await revisarHuerfanosTmp(pool, testStorage, testConfig, true);
    add(
      checks,
      'huerfano tmp borrado',
      huerfanos.revisados && huerfanos.borrados >= 1 && (await testStorage.get(tmpKey)) === null,
      `encontrados=${huerfanos.encontrados} borrados=${huerfanos.borrados}`,
    );
    add(
      checks,
      'revision de huerfanos sin errores',
      huerfanos.errores.length === 0,
      `errores=${huerfanos.errores.length}`,
    );
    add(
      checks,
      'catalogo intacto en revision',
      (await testStorage.get(catalogoKey)) !== null,
      'objeto de catalogo conservado',
    );

    await testStorage.delete(catalogoKey).catch(() => undefined);
    await testStorage.delete(tmpKey).catch(() => undefined);

    // Enrolamiento: la respuesta no debe traer el token.
    const respuestaEnrolar = JSON.stringify(enrolado ?? {});
    add(
      checks,
      'enrolamiento sin token en el cuerpo',
      !respuestaEnrolar.includes(token),
      respuestaEnrolar.includes(token) ? 'token presente' : 'sin token',
    );
  } finally {
    if (sesionId) {
      await pool.query(`UPDATE sesiones_dispositivos SET revocada_en = now() WHERE id = $1`, [sesionId]).catch(() => undefined);
    }
    await pool.query(`DELETE FROM invitaciones WHERE etiqueta = $1`, [etiqueta]).catch(() => undefined);
    await pool.end();
  }

  const fallos = checks.filter((check) => !check.ok);
  if (fallos.length > 0) {
    console.error(`smoke:f7: ${fallos.length} comprobacion(es) fallaron: ${fallos.map((f) => f.nombre).join(', ')}`);
    process.exitCode = 1;
    return;
  }
  console.log(`smoke:f7: ${checks.length} comprobaciones en verde contra dev.`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error('smoke:f7: error', redactSecrets(message));
  process.exitCode = 1;
});
