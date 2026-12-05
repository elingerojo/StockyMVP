import { loadDotEnv } from '../env-load';

/**
 * verify:smoke — producción, solo lectura.
 *
 * Además de la salud, F9 comprueba que una ruta de `/api/*` llega con
 * `Cache-Control: no-store` y `request_id`. Sin dominio propio no hay Cache
 * Rule `Bypass` que crear (D36): el `no-store` del API es la protección real.
 */
interface Comprobacion {
  nombre: string;
  ok: boolean;
  detalle: string;
}

function add(checks: Comprobacion[], nombre: string, ok: boolean, detalle: string): void {
  checks.push({ nombre, ok, detalle });
}

async function main(): Promise<void> {
  loadDotEnv();
  const origin = process.env.API_ORIGIN;
  if (!origin) {
    console.error('verify:smoke: falta API_ORIGIN; se aborta.');
    process.exitCode = 1;
    return;
  }

  const checks: Comprobacion[] = [];
  const base = origin.replace(/\/+$/, '');

  const health = await fetch(`${base}/health`);
  add(checks, 'salud 200', health.ok, `status=${health.status}`);
  add(
    checks,
    'salud sin cache',
    (health.headers.get('cache-control') ?? '').includes('no-store'),
    `cache-control=${health.headers.get('cache-control') ?? 'n/d'}`,
  );
  add(
    checks,
    'salud con request_id',
    Boolean(health.headers.get('x-request-id')),
    `x-request-id=${health.headers.get('x-request-id') ?? 'n/d'}`,
  );

  // Ruta de sesión sin cookie: 401 esperado, y el borde no debe cachearla.
  const sesion = await fetch(`${base}/api/v1/auth/sesion`, {
    headers: { accept: 'application/json' },
  });
  const cache = sesion.headers.get('cache-control') ?? '';
  const requestId = sesion.headers.get('x-request-id') ?? '';
  const cuerpo = (await sesion.json().catch(() => ({}))) as {
    code?: string;
    request_id?: string;
  };
  add(checks, 'api sin sesion 401', sesion.status === 401, `status=${sesion.status}`);
  add(checks, 'api sin cache', cache.includes('no-store'), `cache-control=${cache || 'n/d'}`);
  add(
    checks,
    'api con request_id',
    Boolean(requestId) && requestId === cuerpo.request_id,
    `header=${requestId || 'n/d'} body=${cuerpo.request_id ?? 'n/d'}`,
  );
  add(checks, 'api con code estable', cuerpo.code === 'NO_AUTENTICADO', `code=${cuerpo.code ?? 'n/d'}`);

  for (const check of checks) {
    console.log(`${check.ok ? 'OK  ' : 'FALLA'} ${check.nombre.padEnd(24)} ${check.detalle}`);
  }
  if (checks.some((check) => !check.ok)) {
    process.exitCode = 1;
    return;
  }
  console.log('verify:smoke: salud y no-store de /api/* verificados (solo lectura).');
}

main().catch((error: unknown) => {
  console.error('verify:smoke: error', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
