import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { loadDotEnv, redactSecrets } from '../env-load';
import { loadConfig } from '../config';
import { createPool } from '../db';

export const BASELINE_FILE = join('sql', 'migrations', '001_baseline_v2.sql');

async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();
  if (!config.databaseUrl) {
    console.error(
      'migrate: DATABASE_URL no esta definido. En local delgado no hay base; usa el DATABASE_URL de Neon dev.',
    );
    process.exitCode = 1;
    return;
  }
  const sqlPath = process.env.MIGRATION_FILE ?? join(process.cwd(), BASELINE_FILE);
  const sql = await readFile(sqlPath, 'utf8');
  const pool = createPool(config.databaseUrl);
  try {
    await pool.query(sql);
    console.log(`migrate: linea base aplicada desde ${sqlPath}`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error('migrate: error', redactSecrets(message));
  process.exitCode = 1;
});
