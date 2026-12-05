import { loadDotEnv } from './env-load';
import { loadConfig } from './config';
import { buildDeps } from './build';
import { LoteRunner } from './lotes/runner';

/**
 * Proceso `worker` (D10): consume `lotes` con `FOR UPDATE SKIP LOCKED`, un item
 * por transaccion. Sin `DATABASE_URL` no hay cola que consumir y sale con 0:
 * un exit 0 con `ON_FAILURE` no se reinicia y el servicio no cuesta.
 */
async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();
  if (!config.databaseUrl) {
    // En Railway la falta de base es una configuracion rota, no un modo local:
    // salir con 0 dejaba el servicio "SUCCESS" pero sin consumidor.
    if (process.env.DB_MODE === 'postgres' || process.env.NODE_ENV === 'production') {
      console.error(
        'worker: DATABASE_URL ausente con DB_MODE=postgres/NODE_ENV=production; no se arranca la cola.',
      );
      process.exitCode = 1;
      return;
    }
    console.log('worker: modo fake, sin base; no hay lotes que consumir.');
    return;
  }

  const built = buildDeps(config);
  // El par se comprueba al arrancar como diagnostico (I12), pero un `vision`
  // dormido o recien desplegado no puede dejar la cola sin consumidor: cada
  // item vuelve a comprobar el par y un fallo queda como `VISION_NO_DISPONIBLE`,
  // que es reintentable. Matar el worker aqui lo dejaba inactivo para siempre
  // porque un exit 0 no se reinicia.
  try {
    await built.deps.modelPair.ensure();
    console.log('worker: par de modelos alineado.');
  } catch (error) {
    console.warn(
      `worker: vision no disponible al arrancar (${(error as Error).message}); se reintenta por item.`,
    );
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

  console.log(
    `worker listening (concurrency=${config.workerConcurrency}, lease=${config.workerLeaseSeg}s, db=${config.databaseUrl ? 'postgres' : 'fake'})`,
  );
  try {
    await runner.iniciar();
  } finally {
    await built.close();
  }
}

main().catch((error: unknown) => {
  console.error('worker: error', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
