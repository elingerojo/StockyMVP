import type { Flags, NivelExperiencia } from '@stocky/shared';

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
