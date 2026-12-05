import { Pool } from 'pg';

/**
 * Raw `pg` pool. No ORM, no query builder (I13). The pool is only created when
 * a DATABASE_URL exists; the thin local environment runs without it.
 */
export function createPool(databaseUrl: string): Pool {
  return new Pool({
    connectionString: databaseUrl,
    max: 5,
    // Neon requires TLS; the connection string usually sets sslmode=require.
    ssl: databaseUrl.includes('sslmode=disable') ? undefined : { rejectUnauthorized: false },
  });
}
