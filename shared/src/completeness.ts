import { MIN_FOTOS_SKU } from './constants';
import type { CompletenessInput, FaltantesResult } from './types';

/**
 * Pure completeness function. The same function computes `faltantes` at alta
 * time and validates promotion (00 §9, D20). Colors are pending while no
 * reference has a measured color (`color_lab`).
 */
export function computeFaltantes(input: CompletenessInput): FaltantesResult {
  const faltantes: FaltantesResult['faltantes'] = [];

  if (!Number.isFinite(input.fotoCount) || input.fotoCount < MIN_FOTOS_SKU) {
    faltantes.push('fotos');
  }
  if (!hasText(input.codigo)) faltantes.push('codigo');
  if (typeof input.precio !== 'number' || !Number.isFinite(input.precio) || input.precio < 0) {
    faltantes.push('precio');
  }
  if (!hasText(input.colorHex)) faltantes.push('color_hex');
  if (!input.colorLab || input.colorLab.length !== 3) faltantes.push('color_lab');
  if (!hasText(input.unidadId)) faltantes.push('unidad');
  if (!hasText(input.categoriaId)) faltantes.push('categoria');

  return { faltantes, completo: faltantes.length === 0 };
}

function hasText(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}
