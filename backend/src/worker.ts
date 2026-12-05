import { loadDotEnv } from './env-load';
import { loadConfig } from './config';

/**
 * Worker process (D10). The `SKIP LOCKED` consumer, retries and SSE fan-out
 * land in F6.5. This entry point exists so `npm run worker` is wired from F0.
 */
async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();
  if (!config.databaseUrl) {
    console.log('worker: modo fake, sin base; no hay lotes que consumir.');
    return;
  }
  console.log('worker: base detectada; el consumo de lotes llega en F6.5.');
}

main().catch((error: unknown) => {
  console.error('worker: error', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
