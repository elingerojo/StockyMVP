import { describe, expect, it } from 'vitest';
import { computeFaltantes } from '@stocky/shared';

describe('computeFaltantes', () => {
  it('reports complete when two photos and all fields are present', () => {
    const result = computeFaltantes({
      fotoCount: 2,
      codigo: 'P-1',
      precio: 10,
      colorHex: '#ffffff',
      colorLab: [50, 0, 0],
      unidadId: 'u1',
      categoriaId: 'c1',
    });
    expect(result.completo).toBe(true);
    expect(result.faltantes).toEqual([]);
  });

  it('lists every missing key for an empty draft', () => {
    const result = computeFaltantes({
      fotoCount: 1,
      codigo: null,
      precio: null,
      colorHex: null,
      colorLab: null,
      unidadId: null,
      categoriaId: null,
    });
    expect(result.completo).toBe(false);
    expect(result.faltantes).toEqual([
      'fotos',
      'codigo',
      'precio',
      'color_hex',
      'color_lab',
      'unidad',
      'categoria',
    ]);
  });
});
