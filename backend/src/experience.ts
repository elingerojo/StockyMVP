import type { Pool } from 'pg';
import { NIVELES_EXPERIENCIA, type Flags, type NivelExperiencia } from '@stocky/shared';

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

export class ExperienceService {
  private nivel: NivelExperiencia;

  constructor(initial: NivelExperiencia = 'principiante') {
    this.nivel = initial;
  }

  /**
   * Lee el nivel persistente de `configuracion` al arrancar. El seed de la
   * linea base es `principiante`; elevarlo es una escritura de F8. Sin base,
   * se conserva el default en memoria.
   */
  async cargarNivel(db: Pool | null): Promise<void> {
    if (!db) return;
    try {
      const { rows } = await db.query<{ valor: unknown }>(
        "SELECT valor FROM configuracion WHERE clave = 'nivel_experiencia'",
      );
      const valor = rows[0]?.valor;
      if (typeof valor === 'string' && (NIVELES_EXPERIENCIA as readonly string[]).includes(valor)) {
        this.nivel = valor as NivelExperiencia;
      }
    } catch {
      // Configuracion ausente o ilegible: el default no rompe el arranque.
    }
  }

  getNivel(): NivelExperiencia {
    return this.nivel;
  }

  setNivel(nivel: NivelExperiencia): void {
    this.nivel = nivel;
  }

  flags(): Flags {
    return computeFlags(this.nivel);
  }
}
