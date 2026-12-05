import { describe, expect, it } from 'vitest';
import {
  MOTIVOS,
  SALIDAS,
  SALIDA_UI,
  candidatosDeNivel,
  categoriaSugerida,
  deltaTexto,
  etiquetaDeCandidato,
  puntajeTexto,
  textoDeMotivo,
  uiDeSalida,
  variantesDeProducto,
  type Candidato,
} from '@stocky/shared';

function sku(id: string, productoId: string): Candidato {
  return {
    nivel: 'SKU',
    id,
    producto_id: productoId,
    score: 0.95,
    delta_e: 3.14159,
    codigo: `codigo-${id}`,
  };
}

function categoria(id: string, nombre?: string): Candidato {
  return { nivel: 'CATEGORIA', id, score: 0.7, ...(nombre ? { nombre } : {}) };
}

describe('presentacion de las cinco salidas (F2)', () => {
  it('declara exactamente una fila por salida', () => {
    expect(Object.keys(SALIDA_UI).sort()).toEqual([...SALIDAS].sort());
  });

  it('conmuta cada salida a su forma', () => {
    expect(uiDeSalida('E0_V')).toMatchObject({
      accion: 'confirmar_variante',
      muestraGaleria: false,
      muestraVariantes: false,
      muestraCategorias: false,
      muestraAlta: false,
    });
    expect(uiDeSalida('E0_M')).toMatchObject({
      accion: 'crear_variante',
      muestraVariantes: true,
      muestraAlta: false,
    });
    expect(uiDeSalida('E1')).toMatchObject({
      accion: 'elegir_candidato',
      muestraGaleria: true,
      muestraAlta: false,
    });
    expect(uiDeSalida('CATEGORIAS')).toMatchObject({
      accion: 'elegir_categoria',
      muestraCategorias: true,
      muestraGaleria: false,
    });
    expect(uiDeSalida('ALTA_MANUAL')).toMatchObject({
      accion: 'dar_de_alta',
      muestraAlta: true,
    });
  });

  it('solo E0_V confirma directamente una variante', () => {
    const confirmables = SALIDAS.filter(
      (salida) => SALIDA_UI[salida].accion === 'confirmar_variante',
    );
    expect(confirmables).toEqual(['E0_V']);
  });

  it('ofrece alta en E1 y en ALTA_MANUAL, nunca en E0_V', () => {
    expect(uiDeSalida('E1').accion).toBe('elegir_candidato');
    expect(uiDeSalida('ALTA_MANUAL').muestraAlta).toBe(true);
    expect(uiDeSalida('E0_V').muestraAlta).toBe(false);
  });

  it('explica los nueve motivos', () => {
    for (const motivo of MOTIVOS) {
      expect(textoDeMotivo(motivo).length).toBeGreaterThan(0);
    }
  });
});

describe('agrupacion y etiquetas de candidatos', () => {
  const candidatos: Candidato[] = [
    sku('sku-a', 'prod-1'),
    sku('sku-b', 'prod-2'),
    { nivel: 'PRODUCTO', id: 'prod-1', score: 0.9 },
    categoria('cat-1', 'Candelabros'),
  ];

  it('separa cada nivel y conserva el orden del servidor', () => {
    expect(candidatosDeNivel(candidatos, 'SKU').map((c) => c.id)).toEqual(['sku-a', 'sku-b']);
    expect(candidatosDeNivel(candidatos, 'PRODUCTO').map((c) => c.id)).toEqual(['prod-1']);
    expect(candidatosDeNivel(candidatos, 'CATEGORIA').map((c) => c.id)).toEqual(['cat-1']);
  });

  it('devuelve las variantes del modelo pedido y ninguna de otro', () => {
    expect(variantesDeProducto(candidatos, 'prod-1').map((c) => c.id)).toEqual(['sku-a']);
    expect(variantesDeProducto(candidatos, 'prod-3')).toEqual([]);
    expect(variantesDeProducto(candidatos, null)).toEqual([]);
  });

  it('la categoria sugerida sale de un candidato de nivel CATEGORIA', () => {
    const sugerida = categoriaSugerida(candidatos);
    expect(sugerida?.id).toBe('cat-1');
    expect(sugerida?.nivel).toBe('CATEGORIA');
    expect(categoriaSugerida([sku('s', 'p')])).toBeNull();
  });

  it('delta_e existe para SKU y no se inventa para categoria', () => {
    expect(deltaTexto(sku('s', 'p'))).toBe('3.14');
    expect(deltaTexto(categoria('cat-1'))).toBeNull();
  });

  it('la etiqueta prefiere codigo, luego nombre, luego id corto', () => {
    expect(etiquetaDeCandidato(sku('sku-a', 'prod-1'))).toBe('codigo-sku-a');
    expect(etiquetaDeCandidato(categoria('cat-1', 'Candelabros'))).toBe('Candelabros');
    expect(etiquetaDeCandidato({ nivel: 'PRODUCTO', id: 'abcdef123456', score: 0.5 })).toBe(
      '#abcdef12',
    );
  });

  it('el puntaje se muestra como porcentaje entero', () => {
    expect(puntajeTexto(0.9567)).toBe('96%');
    expect(puntajeTexto(1)).toBe('100%');
  });
});
