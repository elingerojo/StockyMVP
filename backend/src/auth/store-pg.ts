import type { Pool } from 'pg';
import { generateToken, hashToken } from './tokens';
import type {
  InvitacionConsumida,
  InvitacionCreada,
  Sesion,
  SessionStore,
} from './types';

interface SesionRow {
  id: string;
  token_hash: string;
  etiqueta: string;
  elevada_hasta: Date | null;
  expira_en: Date;
  ultimo_uso_en: Date | null;
  revocada_en: Date | null;
  creada_en: Date;
}

function mapSesion(row: SesionRow): Sesion {
  return {
    id: row.id,
    token_hash: row.token_hash,
    etiqueta: row.etiqueta,
    elevada_hasta: row.elevada_hasta,
    expira_en: row.expira_en,
    ultimo_uso_en: row.ultimo_uso_en,
    revocada_en: row.revocada_en,
    creada_en: row.creada_en,
  };
}

/** Postgres-backed session store for dev/production (sesion auth mode). */
export class PgSessionStore implements SessionStore {
  constructor(private readonly pool: Pool) {}

  async createInvitacion(etiqueta: string, ttlHoras: number): Promise<InvitacionCreada> {
    const token = generateToken();
    const result = await this.pool.query<{ id: string; expira_en: Date }>(
      `INSERT INTO invitaciones (token_hash, etiqueta, expira_en)
       VALUES ($1, $2, now() + ($3 || ' hours')::interval)
       RETURNING id, expira_en`,
      [hashToken(token), etiqueta, String(ttlHoras)],
    );
    const row = result.rows[0];
    if (!row) throw new Error('createInvitacion: insert returned no row');
    return { id: row.id, token, etiqueta, expira_en: row.expira_en };
  }

  async consumirInvitacion(token: string): Promise<InvitacionConsumida | null> {
    const result = await this.pool.query<{ id: string; etiqueta: string }>(
      `UPDATE invitaciones SET consumida_en = now()
        WHERE token_hash = $1 AND consumida_en IS NULL AND expira_en > now()
        RETURNING id, etiqueta`,
      [hashToken(token)],
    );
    return result.rows[0] ?? null;
  }

  async createSesion(
    etiqueta: string,
    ttlDias: number,
  ): Promise<{ id: string; token: string; expira_en: Date }> {
    const token = generateToken();
    const result = await this.pool.query<{ id: string; expira_en: Date }>(
      `INSERT INTO sesiones_dispositivos (token_hash, etiqueta, expira_en)
       VALUES ($1, $2, now() + ($3 || ' days')::interval)
       RETURNING id, expira_en`,
      [hashToken(token), etiqueta, String(ttlDias)],
    );
    const row = result.rows[0];
    if (!row) throw new Error('createSesion: insert returned no row');
    return { id: row.id, token, expira_en: row.expira_en };
  }

  async findSesionByToken(token: string): Promise<Sesion | null> {
    const result = await this.pool.query<SesionRow>(
      `SELECT id, token_hash, etiqueta, elevada_hasta, expira_en,
              ultimo_uso_en, revocada_en, creada_en
         FROM sesiones_dispositivos WHERE token_hash = $1`,
      [hashToken(token)],
    );
    const row = result.rows[0];
    return row ? mapSesion(row) : null;
  }

  async touchSesion(id: string): Promise<void> {
    await this.pool.query(`UPDATE sesiones_dispositivos SET ultimo_uso_en = now() WHERE id = $1`, [id]);
  }

  async elevar(id: string, minutos: number): Promise<Date | null> {
    const result = await this.pool.query<{ elevada_hasta: Date }>(
      `UPDATE sesiones_dispositivos
          SET elevada_hasta = now() + ($2 || ' minutes')::interval
        WHERE id = $1 AND revocada_en IS NULL
        RETURNING elevada_hasta`,
      [id, String(minutos)],
    );
    return result.rows[0]?.elevada_hasta ?? null;
  }

  async revocar(id: string): Promise<void> {
    await this.pool.query(`UPDATE sesiones_dispositivos SET revocada_en = now() WHERE id = $1`, [id]);
  }

  async listDispositivos(): Promise<Sesion[]> {
    const result = await this.pool.query<SesionRow>(
      `SELECT id, token_hash, etiqueta, elevada_hasta, expira_en,
              ultimo_uso_en, revocada_en, creada_en
         FROM sesiones_dispositivos
        WHERE revocada_en IS NULL
        ORDER BY creada_en DESC`,
    );
    return result.rows.map(mapSesion);
  }

  async getSesion(id: string): Promise<Sesion | null> {
    const result = await this.pool.query<SesionRow>(
      `SELECT id, token_hash, etiqueta, elevada_hasta, expira_en,
              ultimo_uso_en, revocada_en, creada_en
         FROM sesiones_dispositivos WHERE id = $1`,
      [id],
    );
    const row = result.rows[0];
    return row ? mapSesion(row) : null;
  }
}
