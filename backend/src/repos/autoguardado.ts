import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';

export type AutoguardadoEstado = 'abierto' | 'aplicado' | 'descartado';

export interface AutoguardadoRecord {
  id: string;
  payload: Record<string, unknown>;
  foto_ids: string[];
  estado: AutoguardadoEstado;
  creado_en: Date;
  actualizado_en: Date;
}

export interface AutoguardadoPatch {
  payload?: Record<string, unknown>;
  foto_ids?: string[];
  estado?: AutoguardadoEstado;
}

export interface AutoguardadoRepository {
  create(input: { payload: Record<string, unknown>; foto_ids: string[] }): Promise<AutoguardadoRecord>;
  list(limit: number): Promise<AutoguardadoRecord[]>;
  update(id: string, patch: AutoguardadoPatch): Promise<AutoguardadoRecord | null>;
  remove(id: string): Promise<boolean>;
}

function toDate(value: unknown, fallback: Date): Date {
  if (value instanceof Date) return value;
  if (typeof value === 'string') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return fallback;
}

/**
 * `autoguardados` es solo el formulario de alta en curso (D7, F8): guarda
 * `payload` y `foto_ids`, no participa en identificación ni en stock.
 */
export class MemoryAutoguardadoRepository implements AutoguardadoRepository {
  private readonly rows = new Map<string, AutoguardadoRecord>();

  async create(input: {
    payload: Record<string, unknown>;
    foto_ids: string[];
  }): Promise<AutoguardadoRecord> {
    const now = new Date();
    const record: AutoguardadoRecord = {
      id: randomUUID(),
      payload: input.payload,
      foto_ids: [...input.foto_ids],
      estado: 'abierto',
      creado_en: now,
      actualizado_en: now,
    };
    this.rows.set(record.id, record);
    return record;
  }

  async list(limit: number): Promise<AutoguardadoRecord[]> {
    return [...this.rows.values()]
      .sort((a, b) => b.actualizado_en.getTime() - a.actualizado_en.getTime())
      .slice(0, limit);
  }

  async update(id: string, patch: AutoguardadoPatch): Promise<AutoguardadoRecord | null> {
    const current = this.rows.get(id);
    if (!current) return null;
    const next: AutoguardadoRecord = {
      ...current,
      payload: patch.payload ?? current.payload,
      foto_ids: patch.foto_ids ? [...patch.foto_ids] : current.foto_ids,
      estado: patch.estado ?? current.estado,
      actualizado_en: new Date(),
    };
    this.rows.set(id, next);
    return next;
  }

  async remove(id: string): Promise<boolean> {
    return this.rows.delete(id);
  }
}

function mapRow(row: Record<string, unknown>): AutoguardadoRecord {
  const now = new Date();
  return {
    id: String(row.id),
    payload:
      row.payload && typeof row.payload === 'object'
        ? (row.payload as Record<string, unknown>)
        : {},
    foto_ids: Array.isArray(row.foto_ids) ? (row.foto_ids as string[]) : [],
    estado: (row.estado as AutoguardadoEstado) ?? 'abierto',
    creado_en: toDate(row.creado_en, now),
    actualizado_en: toDate(row.actualizado_en, now),
  };
}

export class PgAutoguardadoRepository implements AutoguardadoRepository {
  constructor(private readonly db: Pool) {}

  async create(input: {
    payload: Record<string, unknown>;
    foto_ids: string[];
  }): Promise<AutoguardadoRecord> {
    const { rows } = await this.db.query<Record<string, unknown>>(
      `INSERT INTO autoguardados (payload, foto_ids)
       VALUES ($1::jsonb, $2::uuid[])
       RETURNING id, payload, foto_ids, estado, creado_en, actualizado_en`,
      [JSON.stringify(input.payload), input.foto_ids],
    );
    return mapRow(rows[0] ?? {});
  }

  async list(limit: number): Promise<AutoguardadoRecord[]> {
    const { rows } = await this.db.query<Record<string, unknown>>(
      `SELECT id, payload, foto_ids, estado, creado_en, actualizado_en
       FROM autoguardados
       ORDER BY actualizado_en DESC
       LIMIT $1`,
      [limit],
    );
    return rows.map(mapRow);
  }

  async update(id: string, patch: AutoguardadoPatch): Promise<AutoguardadoRecord | null> {
    const sets: string[] = [];
    const values: unknown[] = [];
    const push = (fragment: (index: number) => string, value: unknown): void => {
      values.push(value);
      sets.push(fragment(values.length));
    };

    if (patch.payload !== undefined) {
      push((index) => `payload = $${index}::jsonb`, JSON.stringify(patch.payload));
    }
    if (patch.foto_ids !== undefined) {
      push((index) => `foto_ids = $${index}::uuid[]`, patch.foto_ids);
    }
    if (patch.estado !== undefined) {
      push((index) => `estado = $${index}`, patch.estado);
    }
    if (sets.length === 0) return null;
    sets.push('actualizado_en = now()');
    values.push(id);

    const { rows } = await this.db.query<Record<string, unknown>>(
      `UPDATE autoguardados SET ${sets.join(', ')}
       WHERE id = $${values.length}
       RETURNING id, payload, foto_ids, estado, creado_en, actualizado_en`,
      values,
    );
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async remove(id: string): Promise<boolean> {
    const { rowCount } = await this.db.query('DELETE FROM autoguardados WHERE id = $1', [id]);
    return (rowCount ?? 0) > 0;
  }
}
