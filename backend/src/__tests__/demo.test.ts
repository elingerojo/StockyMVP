import { describe, expect, it } from 'vitest';
import { crearAleatorio, generarCatalogoDemo, resumenDemo } from '@stocky/shared';

/**
 * F10 — la demo de cierre es reproducible.
 *
 * Una semilla fija debe producir el mismo plan de catálogo en cualquier
 * proceso y plataforma; dos semillas distintas no deben confundirse. Esto es lo
 * que permite repetir el veredicto de la demo sobre `dev` sin azar.
 */
describe('demo de cierre (F10)', () => {
  it('la misma semilla produce el mismo catálogo', () => {
    const primera = generarCatalogoDemo('stocky-f10');
    const segunda = generarCatalogoDemo('stocky-f10');
    expect(segunda).toEqual(primera);
  });

  it('semillas distintas producen catálogos distintos', () => {
    const primera = generarCatalogoDemo('stocky-f10');
    const segunda = generarCatalogoDemo('stocky-f10-otra');
    expect(segunda).not.toEqual(primera);
    expect(segunda.productos[0]?.variantes[0]?.precio).not.toBe(
      primera.productos[0]?.variantes[0]?.precio,
    );
  });

  it('el generador no depende de Math.random', () => {
    const original = Math.random;
    Math.random = () => {
      throw new Error('la demo no debe usar Math.random');
    };
    try {
      expect(() => generarCatalogoDemo('sin-azar')).not.toThrow();
      const rng = crearAleatorio('sin-azar');
      expect(rng()).toBeGreaterThanOrEqual(0);
      expect(rng()).toBeLessThan(1);
    } finally {
      Math.random = original;
    }
  });

  it('el plan cubre el alta completa que exige la demo', () => {
    const catalogo = generarCatalogoDemo('stocky-f10');
    const resumen = resumenDemo(catalogo);
    expect(resumen.productos).toBe(3);
    expect(resumen.variantes).toBe(6);
    expect(resumen.fotos).toBe(12);
    expect(resumen.movimientos).toBeGreaterThan(0);

    const codigos = new Set<string>();
    for (const producto of catalogo.productos) {
      expect(producto.variantes.length).toBe(2);
      for (const variante of producto.variantes) {
        expect(variante.fotos).toBeGreaterThanOrEqual(2); // I4b
        expect(variante.precio).toBeGreaterThan(0);
        expect(variante.costo_referencia).toBeLessThan(variante.precio);
        expect(variante.color_hex).toMatch(/^#[0-9A-F]{6}$/i);
        expect(codigos.has(variante.codigo)).toBe(false);
        codigos.add(variante.codigo);
      }
    }

    // Toda variante recibe al menos una entrada y el plan incluye una venta.
    for (let producto = 0; producto < catalogo.productos.length; producto += 1) {
      for (let variante = 0; variante < 2; variante += 1) {
        const entradas = catalogo.movimientos.filter(
          (movimiento) =>
            movimiento.producto === producto &&
            movimiento.variante === variante &&
            movimiento.tipo === 'entrada',
        );
        expect(entradas.length).toBe(1);
      }
    }
    expect(catalogo.movimientos.some((movimiento) => movimiento.tipo === 'venta')).toBe(true);
  });
});
