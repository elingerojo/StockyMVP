import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadDotEnv, redactSecrets } from '../env-load';
import { loadConfig } from '../config';
import { createPool } from '../db';
import { BASELINE_FILE } from './migrate';

/**
 * verify:full — fails fast without dev credentials. Applies the baseline to
 * Neon dev and checks the stock view exists. Real vision, R2 dev/ and e2e land
 * in later phases; this entry point is already wired to the dev database.
 */
async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();
  if (!config.databaseUrl) {
    console.error('verify:full: falta DATABASE_URL de Neon dev; se aborta.');
    process.exitCode = 1;
    return;
  }
  const sql = await readFile(join(process.cwd(), BASELINE_FILE), 'utf8');
  const pool = createPool(config.databaseUrl);
  try {
    await pool.query(sql);
    const result = await pool.query<{ n: string }>('SELECT count(*)::text AS n FROM stock_sku');
    console.log(`verify:full: linea base aplicada; stock_sku devuelve ${result.rows[0]?.n ?? '0'} filas.`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error('verify:full: error', redactSecrets(message));
  process.exitCode = 1;
});
