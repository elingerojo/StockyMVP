import { describe, expect, it } from 'vitest';
import type { CandidatoNivel } from '@stocky/shared';
import { decide } from '../decision/engine';
import type { Neighbor, NeighborSet } from '../repos/types';

const QUERY_COLOR = [50, 0, 0];
const SAME_COLOR = [50, 0, 0];

function n(
  nivel: CandidatoNivel,
  ownerId: string,
  shapeSim: number,
  colorLab: number[] | null,
  extra: Partial<Neighbor> = {},
): Neighbor {
  return {
    nivel,
    ownerId,
    productoId: extra.productoId ?? null,
    shapeSim,
    colorLab,
    skuColorLab: extra.skuColorLab ?? colorLab,
    codigo: extra.codigo ?? null,
    nombre: extra.nombre ?? null,
  };
}

function set(partial: Partial<NeighborSet> & { totalActivas: number }): NeighborSet {
  return {
    sku: partial.sku ?? [],
    producto: partial.producto ?? [],
    categoria: partial.categoria ?? [],
    totalActivas: partial.totalActivas,
  };
}

describe('decision cascade (00 §1.2)', () => {
  it('cold start with an empty base', () => {
    const result = decide({ embedding: [], colorLab: QUERY_COLOR, neighbors: set({ totalActivas: 0 }) });
    expect(result.decision).toBe('ALTA_MANUAL');
    expect(result.motivo).toBe('cold_start');
    expect(result.salida).toBe('ALTA_MANUAL');
  });

  it('sin_evidencia when nothing reaches sMin', () => {
    const result = decide({
      embedding: [],
      colorLab: QUERY_COLOR,
      neighbors: set({ totalActivas: 1, sku: [n('SKU', 's1', 0.3, SAME_COLOR)] }),
    });
    expect(result.motivo).toBe('sin_evidencia');
    expect(result.salida).toBe('ALTA_MANUAL');
  });

  it('coincidencia_variante (E0_V) for a strong SKU match', () => {
    const result = decide({
      embedding: [],
      colorLab: QUERY_COLOR,
      neighbors: set({ totalActivas: 1, sku: [n('SKU', 's1', 0.99, SAME_COLOR, { productoId: 'p1' })] }),
    });
    expect(result.decision).toBe('PRODUCTOS');
    expect(result.motivo).toBe('coincidencia_variante');
    expect(result.salida).toBe('E0_V');
    expect(result.candidatos[0]?.nivel).toBe('SKU');
  });

  it('color_incompatible (E0_M) when shape is strong but color is vetoed', () => {
    const result = decide({
      embedding: [],
      colorLab: QUERY_COLOR,
      neighbors: set({
        totalActivas: 1,
        sku: [n('SKU', 's1', 0.99, [50, 80, 80], { productoId: 'p1' })],
      }),
    });
    expect(result.motivo).toBe('color_incompatible');
    expect(result.salida).toBe('E0_M');
  });

  it('two variants of the same parent with a short gap return E0_M', () => {
    const result = decide({
      embedding: [],
      colorLab: QUERY_COLOR,
      neighbors: set({
        totalActivas: 2,
        sku: [
          n('SKU', 's1', 0.99, SAME_COLOR, { productoId: 'p1' }),
          n('SKU', 's2', 0.99, [50, 2, 2], { productoId: 'p1' }),
        ],
      }),
    });
    expect(result.motivo).toBe('coincidencia_modelo');
    expect(result.salida).toBe('E0_M');
  });

  it('two distinct products with a short gap do not return E0_M', () => {
    const result = decide({
      embedding: [],
      colorLab: QUERY_COLOR,
      neighbors: set({
        totalActivas: 2,
        producto: [n('PRODUCTO', 'p1', 0.95, null), n('PRODUCTO', 'p2', 0.95, null)],
      }),
    });
    expect(result.salida).not.toBe('E0_M');
  });

  it('zona_gris (E1) for a product in the grey band', () => {
    const result = decide({
      embedding: [],
      colorLab: QUERY_COLOR,
      neighbors: set({ totalActivas: 1, producto: [n('PRODUCTO', 'p1', 0.65, null)] }),
    });
    expect(result.motivo).toBe('zona_gris');
    expect(result.salida).toBe('E1');
  });

  it('candidatos_debiles (E1) for a weak SKU', () => {
    const result = decide({
      embedding: [],
      colorLab: QUERY_COLOR,
      neighbors: set({ totalActivas: 1, sku: [n('SKU', 's1', 0.7, null, { productoId: 'p1' })] }),
    });
    expect(result.motivo).toBe('candidatos_debiles');
    expect(result.salida).toBe('E1');
  });

  it('empate_visual (CATEGORIAS) on wide dispersion', () => {
    const result = decide({
      embedding: [],
      colorLab: QUERY_COLOR,
      neighbors: set({
        totalActivas: 3,
        categoria: [
          n('CATEGORIA', 'c1', 0.8, null),
          n('CATEGORIA', 'c2', 0.7, null),
          n('CATEGORIA', 'c3', 0.62, null),
        ],
      }),
    });
    expect(result.motivo).toBe('empate_visual');
    expect(result.salida).toBe('CATEGORIAS');
  });

  it('nivel_categoria suggests a category for ALTA_MANUAL', () => {
    const result = decide({
      embedding: [],
      colorLab: QUERY_COLOR,
      neighbors: set({ totalActivas: 1, categoria: [n('CATEGORIA', 'c1', 0.8, null)] }),
    });
    expect(result.decision).toBe('ALTA_MANUAL');
    expect(result.salida).toBe('ALTA_MANUAL');
    expect(result.motivo).toBe('nivel_categoria');
    expect(result.candidatos[0]?.nivel).toBe('CATEGORIA');
  });

  it('never returns the vector', () => {
    const result = decide({
      embedding: [],
      colorLab: QUERY_COLOR,
      neighbors: set({ totalActivas: 1, sku: [n('SKU', 's1', 0.99, SAME_COLOR)] }),
    });
    expect(JSON.stringify(result)).not.toContain('embedding');
  });
});
