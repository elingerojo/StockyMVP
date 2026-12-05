import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import {
  NIVELES_EXPERIENCIA,
  type ActividadNivel,
  type Flags,
  type NivelEfectivo,
  type NivelExperiencia,
  type NivelHistorialItem,
  type NivelPromocion,
} from '@stocky/shared';

/**
 * Nivel de experiencia: no es credencial, limita lo disponible *todavia*.
 * D29: `metricas` no cambia con el nivel; solo cambian `flags` y presentacion.
 */
export function computeFlags(nivel: NivelExperiencia): Flags {
  return {
    puede_lote: nivel === 'intermedio' || nivel === 'avanzado',
    puede_catalogo: true,
  };
}

/** Cifras heredadas de P1; la fuente real es `configuracion.nivel_promocion`. */
export const DEFAULT_PROMOCION: NivelPromocion = {
  altas: 5,
  capturas: 20,
  consultas: 20,
  amplitud: 1,
};

/** P1 se cumple cuando los tres contadores alcanzan su cifra (amplitud 1). */
export function evaluarPromocion(
  actividad: Pick<ActividadNivel, 'altas' | 'capturas' | 'consultas'>,
  promocion: NivelPromocion,
): boolean {
  return (
    actividad.altas >= promocion.altas &&
    actividad.capturas >= promocion.capturas &&
    actividad.consultas >= promocion.consultas
  );
}

function esNivel(value: unknown): value is NivelExperiencia {
  return typeof value === 'string' && (NIVELES_EXPERIENCIA as readonly string[]).includes(value);
}

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return typeof value === 'string' ? value : new Date().toISOString();
}

function mapActividad(row: Record<string, unknown>): ActividadNivel {
  const num = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return {
    altas: num(row.altas),
    capturas: num(row.capturas),
    consultas: num(row.consultas),
    correcciones: num(row.correcciones),
    actualizado_en:
      row.actualizado_en === null || row.actualizado_en === undefined
        ? null
        : toIso(row.actualizado_en),
  };
}

export interface CambioNivel {
  /** `onboarding`, `p1_automatico`, `p5_adelanto`, `selector_autorizado`, `preset_sesion`. */
  origen: string;
  rol: 'operador' | 'administracion' | 'sistema';
  nota?: string | null;
}

/**
 * Estado de experiencia (F8).
 *
 * El nivel persistente vive en `configuracion`; el preset por `x-session-id` es
 * efímero y no cambia el persistente ni deja rastro en el historial. La
 * actividad acumulada (`nivel_actividad`) dispara la promoción P1 leyendo las
 * cifras de `configuracion.nivel_promocion`, nunca de constantes duplicadas.
 *
 * Sin base (entorno delgado y pruebas) el mismo comportamiento corre en
 * memoria, para que `verify:fast` no necesite Postgres.
 */
export class ExperienceService {
  private persistente: NivelExperiencia;
  private readonly db: Pool | null;
  private readonly presetPorSesion = new Map<string, NivelExperiencia>();
  private actividad: ActividadNivel = {
    altas: 0,
    capturas: 0,
    consultas: 0,
    correcciones: 0,
    actualizado_en: null,
  };
  private readonly historialMemoria: NivelHistorialItem[] = [];
  private promocion: NivelPromocion = { ...DEFAULT_PROMOCION };

  constructor(initial: NivelExperiencia = 'principiante', db: Pool | null = null) {
    this.persistente = initial;
    this.db = db;
  }

  /**
   * Lee el nivel persistente, las cifras de promoción y la actividad al
   * arrancar. El seed de la línea base es `principiante`.
   */
  async cargarNivel(db?: Pool | null): Promise<void> {
    const base = db ?? this.db;
    if (!base) return;

    try {
      const nivelRows = await base.query<{ valor: unknown }>(
        "SELECT valor FROM configuracion WHERE clave = 'nivel_experiencia'",
      );
      const valor = nivelRows.rows[0]?.valor;
      if (esNivel(valor)) this.persistente = valor;
    } catch {
      // Configuracion ausente o ilegible: el default no rompe el arranque.
    }

    try {
      const promoRows = await base.query<{ valor: unknown }>(
        "SELECT valor FROM configuracion WHERE clave = 'nivel_promocion'",
      );
      const valor = promoRows.rows[0]?.valor;
      if (valor && typeof valor === 'object') {
        this.promocion = { ...DEFAULT_PROMOCION, ...(valor as Partial<NivelPromocion>) };
      }
    } catch {
      // Se conservan las cifras heredadas.
    }

    try {
      const actRows = await base.query<Record<string, unknown>>(
        "SELECT altas, capturas, consultas, correcciones, actualizado_en FROM nivel_actividad WHERE scope = 'default'",
      );
      const row = actRows.rows[0];
      if (row && typeof row.altas === 'number') this.actividad = mapActividad(row);
    } catch {
      // Sin fila de actividad los contadores arrancan en cero.
    }
  }

  /** Nivel persistente, el que sobrevive a la sesión. */
  getNivel(): NivelExperiencia {
    return this.persistente;
  }

  /** Compatibilidad con el entorno delgado: cambia solo el nivel en memoria. */
  setNivel(nivel: NivelExperiencia): void {
    this.persistente = nivel;
  }

  getPromocion(): NivelPromocion {
    return { ...this.promocion };
  }

  getActividad(): ActividadNivel {
    return { ...this.actividad };
  }

  presetDe(sessionId: string | null | undefined): NivelExperiencia | null {
    if (!sessionId) return null;
    return this.presetPorSesion.get(sessionId) ?? null;
  }

  setPreset(sessionId: string | null | undefined, nivel: NivelExperiencia | null): void {
    if (!sessionId) return;
    if (nivel === null) this.presetPorSesion.delete(sessionId);
    else this.presetPorSesion.set(sessionId, nivel);
  }

  /** El preset expira al cerrar sesión; el nivel persistente no cambia. */
  limpiarPreset(sessionId: string | null | undefined): void {
    if (sessionId) this.presetPorSesion.delete(sessionId);
  }

  nivelEfectivo(sessionId?: string | null): NivelEfectivo {
    const preset = this.presetDe(sessionId);
    return {
      persistente: this.persistente,
      preset,
      efectivo: preset ?? this.persistente,
    };
  }

  flags(sessionId?: string | null): Flags {
    return computeFlags(this.nivelEfectivo(sessionId).efectivo);
  }

  /**
   * Escribe el nivel persistente y deja fila en `nivel_experiencia_historial`.
   * Un cambio de nivel es una decisión de administración; la promoción
   * automática lo hace con `rol = sistema`.
   */
  async cambiarNivel(nivel: NivelExperiencia, cambio: CambioNivel): Promise<NivelHistorialItem> {
    const anterior = this.persistente;
    const item: NivelHistorialItem = {
      id: randomUUID(),
      nivel_anterior: anterior,
      nivel_nuevo: nivel,
      origen: cambio.origen,
      rol: cambio.rol,
      nota: cambio.nota ?? null,
      creado_en: new Date().toISOString(),
    };

    if (this.db) {
      await this.db.query(
        `INSERT INTO configuracion (clave, valor, actualizado_en)
         VALUES ('nivel_experiencia', $1::jsonb, now())
         ON CONFLICT (clave) DO UPDATE
           SET valor = EXCLUDED.valor, actualizado_en = now()`,
        [JSON.stringify(nivel)],
      );
      const { rows } = await this.db.query<{ id: string; creado_en: unknown }>(
        `INSERT INTO nivel_experiencia_historial
           (nivel_anterior, nivel_nuevo, origen, rol, nota)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, creado_en`,
        [anterior, nivel, cambio.origen, cambio.rol, cambio.nota ?? null],
      );
      if (rows[0]) {
        item.id = rows[0].id;
        item.creado_en = toIso(rows[0].creado_en);
      }
    }

    this.persistente = nivel;
    this.historialMemoria.unshift(item);
    if (this.historialMemoria.length > 100) this.historialMemoria.length = 100;
    return item;
  }

  /**
   * Acumula actividad y evalúa P1. Si se cumple, promueve a `intermedio` con
   * `origen = p1_automatico` y `rol = sistema`.
   */
  async registrarActividad(
    delta: Partial<Pick<ActividadNivel, 'altas' | 'capturas' | 'consultas' | 'correcciones'>>,
  ): Promise<{ actividad: ActividadNivel; promovido: boolean }> {
    const d = {
      altas: delta.altas ?? 0,
      capturas: delta.capturas ?? 0,
      consultas: delta.consultas ?? 0,
      correcciones: delta.correcciones ?? 0,
    };
    // P1 dispara al cruzar el umbral, no en cada actividad posterior: así un
    // descenso deliberado a `principiante` no se revierte solo.
    const cumpliaAntes = evaluarPromocion(this.actividad, this.promocion);

    if (this.db) {
      const { rows } = await this.db.query<Record<string, unknown>>(
        `INSERT INTO nivel_actividad (scope, altas, capturas, consultas, correcciones)
         VALUES ('default', $1, $2, $3, $4)
         ON CONFLICT (scope) DO UPDATE SET
           altas = nivel_actividad.altas + EXCLUDED.altas,
           capturas = nivel_actividad.capturas + EXCLUDED.capturas,
           consultas = nivel_actividad.consultas + EXCLUDED.consultas,
           correcciones = nivel_actividad.correcciones + EXCLUDED.correcciones,
           actualizado_en = now()
         RETURNING altas, capturas, consultas, correcciones, actualizado_en`,
        [d.altas, d.capturas, d.consultas, d.correcciones],
      );
      if (rows[0]) this.actividad = mapActividad(rows[0]);
    } else {
      this.actividad = {
        altas: this.actividad.altas + d.altas,
        capturas: this.actividad.capturas + d.capturas,
        consultas: this.actividad.consultas + d.consultas,
        correcciones: this.actividad.correcciones + d.correcciones,
        actualizado_en: new Date().toISOString(),
      };
    }

    const promovido = await this.evaluarPromocionAutomatica(cumpliaAntes);
    return { actividad: { ...this.actividad }, promovido };
  }

  private async evaluarPromocionAutomatica(cumpliaAntes: boolean): Promise<boolean> {
    if (this.persistente !== 'principiante') return false;
    if (cumpliaAntes) return false;
    if (!evaluarPromocion(this.actividad, this.promocion)) return false;
    await this.cambiarNivel('intermedio', {
      origen: 'p1_automatico',
      rol: 'sistema',
      nota: 'P1 cumplido: altas, capturas y consultas alcanzaron su cifra',
    });
    return true;
  }

  /** Historial de nivel, los últimos cambios primero. */
  async historial(limit = 20): Promise<NivelHistorialItem[]> {
    if (this.db) {
      const { rows } = await this.db.query<Record<string, unknown>>(
        `SELECT id, nivel_anterior, nivel_nuevo, origen, rol, nota, creado_en
         FROM nivel_experiencia_historial
         ORDER BY creado_en DESC
         LIMIT $1`,
        [limit],
      );
      return rows.map((row) => ({
        id: String(row.id),
        nivel_anterior: row.nivel_anterior as NivelExperiencia,
        nivel_nuevo: row.nivel_nuevo as NivelExperiencia,
        origen: String(row.origen),
        rol: String(row.rol),
        nota: row.nota === null || row.nota === undefined ? null : String(row.nota),
        creado_en: toIso(row.creado_en),
      }));
    }
    return this.historialMemoria.slice(0, limit);
  }
}
