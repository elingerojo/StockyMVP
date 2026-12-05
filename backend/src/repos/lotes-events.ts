import type { Pool, PoolClient } from 'pg';
import type { LoteProgresoEvento } from '@stocky/shared';
import type { LoteEvents } from './types';

const CANAL = 'lote_eventos';

/** Fan-out en memoria para el ambiente delgado y las pruebas de `verify:fast`. */
export class MemoryLoteEvents implements LoteEvents {
  private readonly listeners = new Map<string, Set<(evento: LoteProgresoEvento) => void>>();

  async publish(evento: LoteProgresoEvento): Promise<void> {
    const set = this.listeners.get(evento.lote_id);
    if (!set) return;
    for (const listener of [...set]) listener(evento);
  }

  async subscribe(
    loteId: string,
    listener: (evento: LoteProgresoEvento) => void,
  ): Promise<() => void> {
    const set = this.listeners.get(loteId) ?? new Set();
    set.add(listener);
    this.listeners.set(loteId, set);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(loteId);
    };
  }

  async close(): Promise<void> {
    this.listeners.clear();
  }
}

/**
 * `pg_notify` es el bus: el repositorio publica dentro de la transaccion que
 * actualiza el lote y este objeto mantiene un unico `LISTEN` sobre el pool.
 * El listener arranca en la primera suscripcion y se cierra con `close()`.
 */
export class PgLoteEvents implements LoteEvents {
  private client: PoolClient | null = null;
  private starting: Promise<void> | null = null;
  private readonly listeners = new Map<string, Set<(evento: LoteProgresoEvento) => void>>();

  constructor(private readonly pool: Pool) {}

  private async ensureListener(): Promise<void> {
    if (this.client) return;
    if (this.starting) return this.starting;
    this.starting = (async () => {
      const client = await this.pool.connect();
      client.on('notification', (message) => {
        if (message.channel !== CANAL || !message.payload) return;
        let evento: LoteProgresoEvento;
        try {
          evento = JSON.parse(message.payload) as LoteProgresoEvento;
        } catch {
          return;
        }
        const set = this.listeners.get(evento.lote_id);
        if (!set) return;
        for (const listener of [...set]) listener(evento);
      });
      await client.query(`LISTEN ${CANAL}`);
      this.client = client;
    })();
    try {
      await this.starting;
    } finally {
      this.starting = null;
    }
  }

  async publish(evento: LoteProgresoEvento): Promise<void> {
    // El repositorio ya hizo `pg_notify` en la transaccion; aqui solo se
    // entrega el evento al proceso emisor sin duplicar el aviso en la base.
    const set = this.listeners.get(evento.lote_id);
    if (!set) return;
    for (const listener of [...set]) listener(evento);
  }

  async subscribe(
    loteId: string,
    listener: (evento: LoteProgresoEvento) => void,
  ): Promise<() => void> {
    await this.ensureListener();
    const set = this.listeners.get(loteId) ?? new Set();
    set.add(listener);
    this.listeners.set(loteId, set);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(loteId);
    };
  }

  async close(): Promise<void> {
    this.listeners.clear();
    const client = this.client;
    this.client = null;
    if (!client) return;
    await client.query(`UNLISTEN ${CANAL}`).catch(() => undefined);
    client.release();
  }
}
