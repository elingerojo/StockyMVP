import { computed, inject, Injectable, signal } from "@angular/core";
import { NIVELES_EXPERIENCIA, type NivelExperiencia } from "@stocky/shared";
import { StockyApi } from "./api";

/**
 * Nivel de experiencia efectivo del aparato.
 *
 * `puede_lote` vive en `flags` calculados por el servidor, pero la galería es
 * una decisión de UI que depende del nivel: solo `intermedio` y `avanzado`
 * pueden subir una foto ya tomada; el `principiante` fotografía en el momento.
 *
 * El último nivel conocido se guarda en `localStorage`. No es una credencial
 * —solo decide qué botón se ofrece— y evita ocultar la galería por un fallo de
 * red al arrancar.
 */
const CLAVE_NIVEL = "stocky-nivel-efectivo";

function esNivel(valor: unknown): valor is NivelExperiencia {
  return typeof valor === "string" && (NIVELES_EXPERIENCIA as readonly string[]).includes(valor);
}

function leerGuardado(): NivelExperiencia | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const valor = localStorage.getItem(CLAVE_NIVEL);
    return esNivel(valor) ? valor : null;
  } catch {
    return null;
  }
}

@Injectable({ providedIn: "root" })
export class NivelActual {
  private readonly api = inject(StockyApi);
  private readonly nivel = signal<NivelExperiencia | null>(leerGuardado());

  readonly efectivo = this.nivel.asReadonly();

  /** El principiante solo fotografía en el momento; la galería llega con el nivel. */
  readonly puedeGaleria = computed(() => {
    const nivel = this.nivel();
    return nivel === "intermedio" || nivel === "avanzado";
  });

  fijar(nivel: NivelExperiencia | null): void {
    this.nivel.set(nivel);
    if (typeof localStorage === "undefined") return;
    try {
      if (nivel) localStorage.setItem(CLAVE_NIVEL, nivel);
      else localStorage.removeItem(CLAVE_NIVEL);
    } catch {
      // Sin almacenamiento el nivel se queda en memoria.
    }
  }

  /** `GET /experience` con el preset de la pestaña; un fallo conserva el último conocido. */
  async refrescar(): Promise<void> {
    try {
      const experiencia = await this.api.experiencia();
      this.fijar(experiencia.nivel.efectivo);
    } catch {
      // Sin sesión o sin red no se pisa el último nivel conocido.
    }
  }
}
