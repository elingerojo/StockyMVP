import { loadDotEnv } from '../env-load';
import { loadConfig } from '../config';
import { createPool } from '../db';
import { createObjectStorage } from '../storage';
import { runPurge } from '../maintenance/purge';

/**
 * purge — mantenimiento programado (F7).
 *
 *   npm run purge                  aplica el barrido diario
 *   npm run purge -- --informe     recorre las reglas sin escribir
 *   npm run purge -- --huerfanos   añade la revisión trimestral de `tmp/`
 *
 * Sin `DATABASE_URL` no hay base ni objetos: el ambiente delgado informa
 * `sin_base` y termina con 0.
 */
async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();
  const args = process.argv.slice(2);
  const informe = args.includes('--informe');
  const incluirHuerfanos = args.includes('--huerfanos');

  const storage = createObjectStorage(config);
  const pool = config.databaseUrl ? createPool(config.databaseUrl) : null;

  try {
    const report = await runPurge(pool, storage, config, {
      apply: !informe,
      incluirHuerfanos,
    });
    if (report.sin_base) {
      console.log('purge: modo fake, sin base ni objetos; nada que purgar.');
      return;
    }
    console.log(
      `purge: ${informe ? 'informe (sin escribir)' : 'barrido aplicado'}\n` +
        JSON.stringify(report, null, 2),
    );
  } finally {
    if (pool) await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error('purge: error', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
