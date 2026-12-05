import { randomUUID } from 'node:crypto';
import { generateToken, hashToken } from './tokens';
import type {
  InvitacionConsumida,
  InvitacionCreada,
  Sesion,
  SessionStore,
} from './types';

interface InvitacionRecord {
  id: string;
  token_hash: string;
  etiqueta: string;
  expira_en: Date;
  consumida_en: Date | null;
}

/**
 * In-memory session store for the thin local environment (no DATABASE_URL).
 * It mirrors the Postgres semantics: single-use invitation with atomic consume,
 * elevation as row state, revocation, per-device sessions.
 */
export class MemorySessionStore implements SessionStore {
  private readonly invitaciones = new Map<string, InvitacionRecord>();
  private readonly sesiones = new Map<string, Sesion>();

  async createInvitacion(etiqueta: string, ttlHoras: number): Promise<InvitacionCreada> {
    const token = generateToken();
    const record: InvitacionRecord = {
      id: randomUUID(),
      token_hash: hashToken(token),
      etiqueta,
      expira_en: new Date(Date.now() + ttlHoras * 3600 * 1000),
      consumida_en: null,
    };
    this.invitaciones.set(record.token_hash, record);
    return { id: record.id, token, etiqueta, expira_en: record.expira_en };
  }

  async consumirInvitacion(token: string): Promise<InvitacionConsumida | null> {
    const record = this.invitaciones.get(hashToken(token));
    if (!record) return null;
    if (record.consumida_en) return null;
    if (record.expira_en.getTime() <= Date.now()) return null;
    record.consumida_en = new Date();
    return { id: record.id, etiqueta: record.etiqueta };
  }

  async createSesion(
    etiqueta: string,
    ttlDias: number,
  ): Promise<{ id: string; token: string; expira_en: Date }> {
    const token = generateToken();
    const sesion: Sesion = {
      id: randomUUID(),
      token_hash: hashToken(token),
      etiqueta,
      elevada_hasta: null,
      expira_en: new Date(Date.now() + ttlDias * 24 * 3600 * 1000),
      ultimo_uso_en: new Date(),
      revocada_en: null,
      creada_en: new Date(),
    };
    this.sesiones.set(sesion.id, sesion);
    return { id: sesion.id, token, expira_en: sesion.expira_en };
  }

  async findSesionByToken(token: string): Promise<Sesion | null> {
    const hash = hashToken(token);
    for (const sesion of this.sesiones.values()) {
      if (sesion.token_hash === hash) return { ...sesion };
    }
    return null;
  }

  async touchSesion(id: string): Promise<void> {
    const sesion = this.sesiones.get(id);
    if (sesion) sesion.ultimo_uso_en = new Date();
  }

  async elevar(id: string, minutos: number): Promise<Date | null> {
    const sesion = this.sesiones.get(id);
    if (!sesion) return null;
    const until = new Date(Date.now() + minutos * 60 * 1000);
    sesion.elevada_hasta = until;
    return until;
  }

  async revocar(id: string): Promise<void> {
    const sesion = this.sesiones.get(id);
    if (sesion) sesion.revocada_en = new Date();
  }

  async listDispositivos(): Promise<Sesion[]> {
    return [...this.sesiones.values()]
      .filter((sesion) => !sesion.revocada_en)
      .sort((a, b) => b.creada_en.getTime() - a.creada_en.getTime())
      .map((sesion) => ({ ...sesion }));
  }

  async getSesion(id: string): Promise<Sesion | null> {
    const sesion = this.sesiones.get(id);
    return sesion ? { ...sesion } : null;
  }
}
