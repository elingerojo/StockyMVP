import { loadDotEnv, redactSecrets } from '../env-load';
import { loadConfig } from '../config';
import { createPool } from '../db';

/**
 * Safe preflight: connects with DATABASE_URL and prints only non-secret facts
 * (database name, table count, pgvector/pgcrypto presence). It never prints the
 * connection string.
 */
async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();
  if (!config.databaseUrl) {
    console.error('db:check: falta DATABASE_URL. Crea un .env en la raiz (esta git-ignored).');
    process.exitCode = 1;
    return;
  }

  const pool = createPool(config.databaseUrl);
  try {
    const info = await pool.query<{ db: string }>('SELECT current_database() AS db');
    const tables = await pool.query<{ n: string }>(
      `SELECT count(*)::text AS n
         FROM information_schema.tables
        WHERE table_schema = 'public'`,
    );
    const extensions = await pool.query<{ extname: string; extversion: string }>(
      `SELECT extname, extversion FROM pg_extension WHERE extname IN ('vector', 'pgcrypto')`,
    );

    console.log(
      `db:check: conectado a "${info.rows[0]?.db ?? '?'}" (${tables.rows[0]?.n ?? '0'} tablas en public).`,
    );
    const names = extensions.rows.map((row) => `${row.extname}@${row.extversion}`);
    console.log(`db:check: extensiones: ${names.length > 0 ? names.join(', ') : 'ninguna de vector/pgcrypto'}`);
    const hasVector = extensions.rows.some((row) => row.extname === 'vector');
    console.log(`db:check: pgvector ${hasVector ? 'presente' : 'AUSENTE (la migracion lo requiere)'}`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error('db:check: error', redactSecrets(message));
  process.exitCode = 1;
});
