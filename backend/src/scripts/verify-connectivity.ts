import { loadDotEnv } from '../env-load';

/**
 * verify:connectivity — F0, solo lectura.
 *
 * Responde una sola pregunta por servicio: responde o no responde. No juzga la
 * calidad ni la preparacion: `/health/db` valida el enlace real a Neon con un
 * `SELECT 1`, y `/health/vision` es el unico camino que cruza la red privada,
 * porque el servicio de vision no tiene dominio publico.
 *
 * Ojo: vision contesta 503 en `/ready` hasta que F3 cargue los pesos. Eso es
 * `not_ready`, no un fallo de conectividad, y por eso el veredicto se apoya en
 * `reachable` y no en el codigo HTTP.
 */

const DEFAULT_ORIGIN = 'https://stockybackend-dev.up.railway.app';
const ATTEMPTS = 3;
const RETRY_MS = 5_000;
const TIMEOUT_MS = 20_000;

interface Answer {
  status?: number;
  body: Record<string, unknown> | null;
  error?: string;
}

async function get(origin: string, path: string): Promise<Answer> {
  try {
    const response = await fetch(`${origin}${path}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    let body: Record<string, unknown> | null = null;
    try {
      body = (await response.json()) as Record<string, unknown>;
    } catch {
      body = null;
    }
    return { status: response.status, body };
  } catch (error) {
    return { body: null, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Un 503 util dice algo (por ejemplo "sin pesos"): repetirlo no aporta nada. */
function sinRespuesta(answer: Answer): boolean {
  return answer.status === undefined || answer.status >= 500;
}

/** Reintenta porque vision puede estar dormido y tardar en despertar. */
async function getWithRetry(
  origin: string,
  path: string,
  shouldRetry: (answer: Answer) => boolean = sinRespuesta,
): Promise<Answer> {
  let answer = await get(origin, path);
  for (let attempt = 2; attempt <= ATTEMPTS; attempt += 1) {
    if (!shouldRetry(answer)) break;
    console.log(`      intento ${attempt}/${ATTEMPTS} en ${RETRY_MS / 1000}s...`);
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    answer = await get(origin, path);
  }
  return answer;
}

function report(label: string, ok: boolean, detail: string): boolean {
  console.log(`${ok ? 'OK  ' : 'FALLA'} ${label.padEnd(18)} ${detail}`);
  return ok;
}

async function main(): Promise<void> {
  loadDotEnv();
  const argIndex = process.argv.indexOf('--origin');
  const origin =
    (argIndex !== -1 ? process.argv[argIndex + 1] : undefined) ?? process.env.API_ORIGIN ?? DEFAULT_ORIGIN;

  console.log(`verify:connectivity: ${origin}`);

  const health = await getWithRetry(origin, '/health');
  const apiOk = report(
    'api',
    health.status === 200 && health.body?.status === 'ok',
    health.error ? `sin respuesta (${health.error})` : `${health.status} revision=${String(health.body?.revision ?? 'n/d')}`,
  );

  const db = await getWithRetry(origin, '/health/db');
  const dbOk = report(
    'db (Neon)',
    db.status === 200 && db.body?.status === 'ok',
    db.error ? `sin respuesta (${db.error})` : `${db.status} estado=${String(db.body?.status ?? 'n/d')}`,
  );

  // Vision solo se reintenta si el enlace consta roto: un `not_ready` ya
  // prueba lo que este script quiere saber.
  const vision = await getWithRetry(origin, '/health/vision', (answer) => answer.body?.reachable !== true);
  const visionStatus = String(vision.body?.status ?? 'n/d');
  const visionOk = report(
    'vision (privada)',
    vision.body?.reachable === true,
    vision.error
      ? `sin respuesta (${vision.error})`
      : `enlace=${vision.body?.reachable === true ? 'ok' : 'roto'} estado=${visionStatus}` +
        (visionStatus === 'not_ready' ? ' (esperado hasta F3: sin pesos)' : ''),
  );

  const pair = await get(origin, '/health/model-pair');
  console.log(
    `INFO  ${'vision+db'.padEnd(18)} ${pair.status ?? 'n/d'} estado=${String(pair.body?.status ?? 'n/d')} (informativo, depende de modelos_vision)`,
  );

  const fallos = [!apiOk && 'api', !dbOk && 'db', !visionOk && 'vision'].filter(Boolean);
  if (fallos.length > 0) {
    console.error(`verify:connectivity: fallo ${fallos.join(', ')}`);
    process.exitCode = 1;
    return;
  }
  console.log('verify:connectivity: api, db y vision alcanzables (solo lectura).');
}

main().catch((error: unknown) => {
  console.error('verify:connectivity: error', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
