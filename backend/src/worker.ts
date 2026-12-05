import { loadDotEnv } from './env-load';
import { loadConfig } from './config';
import { buildDeps } from './build';
import { LoteRunner } from './lotes/runner';
import { installRedactingConsole, logJson } from './observability/logger';
import { createSentry } from './observability/sentry';

/**
 * Proceso `worker` (D10): consume `lotes` con `FOR UPDATE SKIP LOCKED`, un item
 * por transaccion. Sin `DATABASE_URL` no hay cola que consumir y sale con 0:
 * un exit 0 con `ON_FAILURE` no se reinicia y el servicio no cuesta.
 */
async function main(): Promise<void> {
  loadDotEnv();
  // F9: el worker comparte la redacción y el reporter de la API.
  installRedactingConsole();
  const config = loadConfig();
  const sentry = createSentry({
    ...config,
    // `api` es el default de config; el worker se distingue salvo que el
    // ambiente declare explícitamente otro tag.
    sentryService: config.sentryService === 'api' ? 'worker' : config.sentryService,
  });
  if (!config.databaseUrl) {
    // En Railway la falta de base es una configuracion rota, no un modo local:
    // salir con 0 dejaba el servicio "SUCCESS" pero sin consumidor.
    if (process.env.DB_MODE === 'postgres' || process.env.NODE_ENV === 'production') {
      logJson('error', 'worker_sin_base', {
        detalle: 'DATABASE_URL ausente con DB_MODE=postgres/NODE_ENV=production',
      });
      process.exitCode = 1;
      return;
    }
    logJson('info', 'worker_fake', { detalle: 'sin base; no hay lotes que consumir' });
    return;
  }

  const built = buildDeps(config);
  built.deps.sentry = sentry;
  // El par se comprueba al arrancar como diagnostico (I12), pero un `vision`
  // dormido o recien desplegado no puede dejar la cola sin consumidor: cada
  // item vuelve a comprobar el par y un fallo queda como `VISION_NO_DISPONIBLE`,
  // que es reintentable. Matar el worker aqui lo dejaba inactivo para siempre
  // porque un exit 0 no se reinicia.
  try {
    await built.deps.modelPair.ensure();
    logJson('info', 'worker_par_alineado');
  } catch (error) {
    logJson('warn', 'worker_vision_no_disponible', { error });
  }

  const runner = new LoteRunner(built.deps, {
    concurrency: config.workerConcurrency,
    leaseSegundos: config.workerLeaseSeg,
    maxIntentos: config.workerMaxIntentos,
    pollMs: config.workerPollMs,
  });

  const parar = (): void => {
    runner.detener();
  };
  process.on('SIGINT', parar);
  process.on('SIGTERM', parar);

  logJson('info', 'worker_listo', {
    concurrency: config.workerConcurrency,
    lease_seg: config.workerLeaseSeg,
    db: config.databaseUrl ? 'postgres' : 'fake',
    sentry: sentry.enabled ? 'on' : 'off',
  });
  try {
    await runner.iniciar();
  } finally {
    await built.close();
  }
}

main().catch((error: unknown) => {
  const config = loadConfig();
  createSentry({
    ...config,
    sentryService: config.sentryService === 'api' ? 'worker' : config.sentryService,
  }).captureException(error, {
    route: 'worker/main',
    extra: { error },
  });
  logJson('error', 'worker_error', { error });
  process.exitCode = 1;
});
