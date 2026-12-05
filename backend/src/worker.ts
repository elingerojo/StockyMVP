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
    console.log('worker: modo fake, sin base; no hay lotes que consumir.');
    return;
  }

  const built = buildDeps(config);
  // I12: el par de modelos debe estar alineado antes de gastar inferencia.
  try {
    await built.deps.modelPair.ensure();
  } catch (error) {
    console.error(
      `worker: par de modelos desalineado: ${(error as Error).message}`,
    );
    await built.close();
    process.exitCode = 1;
    return;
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
    `worker listening (concurrency=${config.workerConcurrency}, lease=${config.workerLeaseSeg}s)`,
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
