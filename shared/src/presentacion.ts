import type { Candidato } from './types';
import type { CandidatoNivel, Motivo, Salida } from './constants';

/**
 * Presentacion de la respuesta de `POST /capturas` (F2).
 *
 * La `salida` la calcula el servidor y no se recalcula aqui: este modulo solo
 * decide que forma toma la pantalla. Lo que siempre esta disponible no lleva
 * bandera; lo que depende del nivel lo resuelve `flags` en el servidor.
 */

export type AccionPrincipal =
  | 'confirmar_variante'
  | 'crear_variante'
  | 'elegir_candidato'
  | 'elegir_categoria'
  | 'dar_de_alta';

export interface SalidaUi {
  readonly titulo: string;
  readonly detalle: string;
  readonly accion: AccionPrincipal;
  readonly muestraGaleria: boolean;
  readonly muestraVariantes: boolean;
  readonly muestraCategorias: boolean;
  readonly muestraAlta: boolean;
}

/** Una fila por salida de 00 §1: el conmutador de la pantalla de resultado. */
export const SALIDA_UI: Record<Salida, SalidaUi> = {
  E0_V: {
    titulo: 'Variante exacta',
    detalle: 'La pieza coincide con una variante activa. Confirma la cantidad.',
    accion: 'confirmar_variante',
    muestraGaleria: false,
    muestraVariantes: false,
    muestraCategorias: false,
    muestraAlta: false,
  },
  E0_M: {
    titulo: 'Modelo identificado',
    detalle:
      'La forma es del modelo, pero ninguna variante se separa con seguridad. Elige una variante o crea una nueva.',
    accion: 'crear_variante',
    muestraGaleria: false,
    muestraVariantes: true,
    muestraCategorias: false,
    muestraAlta: false,
  },
  E1: {
    titulo: 'Familia parecida',
    detalle: 'Hay vecindario visual pero no identidad. Elige un candidato o da de alta la pieza.',
    accion: 'elegir_candidato',
    muestraGaleria: true,
    muestraVariantes: false,
    muestraCategorias: false,
    muestraAlta: false,
  },
  CATEGORIAS: {
    titulo: 'Empate visual',
    detalle:
      'Varios candidatos empatan. Elige una categoría y la búsqueda se repite sin volver a subir la foto.',
    accion: 'elegir_categoria',
    muestraGaleria: false,
    muestraVariantes: false,
    muestraCategorias: true,
    muestraAlta: false,
  },
  ALTA_MANUAL: {
    titulo: 'Alta manual',
    detalle: 'No hay evidencia suficiente para identificar la pieza.',
    accion: 'dar_de_alta',
    muestraGaleria: false,
    muestraVariantes: false,
    muestraCategorias: false,
    muestraAlta: true,
  },
};

export function uiDeSalida(salida: Salida): SalidaUi {
  return SALIDA_UI[salida];
}

/** Texto operatorio del diagnostico de maquina: `motivo` se explica, no se oculta. */
const MOTIVO_TEXTO: Record<Motivo, string> = {
  cold_start: 'La base de referencias está vacía.',
  sin_evidencia: 'Ninguna referencia se parece lo suficiente.',
  coincidencia_variante: 'Coincidencia fuerte con una variante.',
  color_incompatible: 'La forma coincide, pero el color está fuera de la tolerancia.',
  coincidencia_modelo: 'El modelo es seguro; la variante no.',
  zona_gris: 'Parecido intermedio: hay candidatos, pero sin certeza.',
  candidatos_debiles: 'Solo hay vecinos débiles.',
  empate_visual: 'Empate visual entre varios candidatos.',
  nivel_categoria: 'Solo hay referencias de nivel categoría.',
};

export function textoDeMotivo(motivo: Motivo): string {
  return MOTIVO_TEXTO[motivo];
}

export function candidatosDeNivel(
  candidatos: readonly Candidato[],
  nivel: CandidatoNivel,
): Candidato[] {
  return candidatos.filter((candidato) => candidato.nivel === nivel);
}

/** Variantes del modelo dentro del vecindario devuelto. */
export function variantesDeProducto(
  candidatos: readonly Candidato[],
  productoId: string | null | undefined,
): Candidato[] {
  if (!productoId) return [];
  return candidatos.filter(
    (candidato) => candidato.nivel === 'SKU' && candidato.producto_id === productoId,
  );
}

/** La categoria sugerida viaja en `candidatos[]` con `nivel = CATEGORIA`. */
export function categoriaSugerida(candidatos: readonly Candidato[]): Candidato | null {
  return candidatosDeNivel(candidatos, 'CATEGORIA')[0] ?? null;
}

export function etiquetaDeCandidato(candidato: Candidato): string {
  return candidato.codigo ?? candidato.nombre ?? `#${candidato.id.slice(0, 8)}`;
}

export function puntajeTexto(score: number): string {
  return `${Math.round(score * 100)}%`;
}

/** `delta_e` solo existe para SKU y PRODUCTO; nunca se inventa para una categoria. */
export function deltaTexto(candidato: Candidato): string | null {
  if (candidato.delta_e === undefined) return null;
  return candidato.delta_e.toFixed(2);
}
