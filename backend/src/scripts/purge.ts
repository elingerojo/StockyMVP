import { loadDotEnv } from '../env-load';
import { loadConfig } from '../config';

/**
 * purge — scheduled maintenance. Full lifecycle and tmp/ sweeping land in F7.
 * In the thin local environment there is no database or object store.
 */
async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();
  if (!config.databaseUrl) {
    console.log('purge: modo fake, sin base ni objetos; nada que purgar.');
    return;
  }
  console.log('purge: base detectada; la purga completa (ciclo de vida y tmp/) llega en F7.');
}

main().catch((error: unknown) => {
  console.error('purge: error', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
