/**
 * F10 — datos sintéticos deterministas de la demo de cierre.
 *
 * La demo corre sobre `dev` y necesita ser **reproducible**: la misma semilla
 * produce exactamente el mismo catálogo (nombres, códigos, precios, colores,
 * cantidades y plan de capturas), sin leer reloj ni azar del sistema. Así un
 * veredicto de la demo se puede repetir y comparar.
 *
 * Este módulo es puro: no toca red, base de datos ni el sistema de archivos, y
 * por eso se verifica en `verify:fast`. Las fotos sintéticas y las llamadas HTTP
 * viven en `scripts/demo.ts`; aquí solo está el plan de datos.
 */

export interface DemoVariante {
  codigo: string;
  atributos: Record<string, string>;
  precio: number;
  costo_referencia: number;
  color_hex: string;
  color_nombre: string;
  /** Imágenes con las que se da de alta la variante (I4b exige dos). */
  fotos: number;
}

export interface DemoProducto {
  nombre: string;
  categoria: string;
  ubicacion: string;
  variantes: DemoVariante[];
}

export interface DemoMovimiento {
  producto: number;
  variante: number;
  tipo: 'entrada' | 'venta';
  cantidad: number;
}

export interface DemoCatalogo {
  seed: string;
  productos: DemoProducto[];
  movimientos: DemoMovimiento[];
}

const NOMBRES = [
  'Candelabro de latón',
  'Florero de cerámica',
  'Centro de mesa alto',
  'Base de madera',
  'Mantelería de lino',
  'Letrero de bienvenida',
] as const;

const CATEGORIAS = [
  'candelabros',
  'floreros',
  'centros-de-mesa',
  'bases',
  'manteleria',
  'letreros',
] as const;

const UBICACIONES = ['bodega-a', 'bodega-b', 'estante-3', 'estante-4'] as const;

const COLORES = [
  { hex: '#C0392B', nombre: 'rojo' },
  { hex: '#2E86C1', nombre: 'azul' },
  { hex: '#D4AC0D', nombre: 'dorado' },
  { hex: '#117864', nombre: 'verde' },
  { hex: '#7D3C98', nombre: 'violeta' },
  { hex: '#E8E8E8', nombre: 'blanco' },
] as const;

/** FNV-1a de 32 bits: estable entre procesos y plataformas. */
function fnv1a(texto: string): number {
  let hash = 0x811c9dc5;
  for (let indice = 0; indice < texto.length; indice += 1) {
    hash ^= texto.charCodeAt(indice);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Generador mulberry32 sembrado con FNV-1a. Devuelve floats en `[0, 1)` y no
 * depende de `Math.random`, así que dos ejecuciones con la misma semilla
 * recorren exactamente la misma secuencia.
 */
export function crearAleatorio(seed: string): () => number {
  let estado = fnv1a(seed) || 0x9e3779b9;
  return () => {
    estado = (estado + 0x6d2b79f5) | 0;
    let t = estado;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function elegir<T>(rng: () => number, opciones: readonly T[]): T {
  const indice = Math.min(opciones.length - 1, Math.floor(rng() * opciones.length));
  return opciones[indice] as T;
}

function codigoDemo(seed: string, numero: number): string {
  const hash = fnv1a(seed).toString(16).padStart(8, '0').slice(0, 8);
  return `demo-${hash}-${String(numero).padStart(3, '0')}`;
}

/**
 * Plan de catálogo determinista: tres productos con dos variantes cada uno y su
 * libro inicial. La semilla mueve nombres, colores, precios y cantidades.
 */
export function generarCatalogoDemo(seed = 'stocky-f10'): DemoCatalogo {
  const rng = crearAleatorio(seed);
  const productos: DemoProducto[] = [];
  const movimientos: DemoMovimiento[] = [];
  let codigo = 1;

  for (let indice = 0; indice < 3; indice += 1) {
    const nombre = NOMBRES[indice % NOMBRES.length] as string;
    const categoria = CATEGORIAS[indice % CATEGORIAS.length] as string;
    const ubicacion = elegir(rng, UBICACIONES);

    const variantes: DemoVariante[] = [];
    for (let v = 0; v < 2; v += 1) {
      const color = elegir(rng, COLORES);
      const precio = 80 + Math.floor(rng() * 120);
      const margen = 0.35 + rng() * 0.2;
      const cantidadEntrada = 3 + Math.floor(rng() * 4);
      variantes.push({
        codigo: codigoDemo(seed, codigo),
        atributos: { color: color.nombre, acabado: v === 0 ? 'mate' : 'brillante' },
        precio,
        costo_referencia: Math.round(precio * margen),
        color_hex: color.hex,
        color_nombre: color.nombre,
        fotos: 2,
      });
      movimientos.push({ producto: indice, variante: v, tipo: 'entrada', cantidad: cantidadEntrada });
      codigo += 1;
    }

    // Una venta por producto para que el libro no sea solo entradas.
    movimientos.push({ producto: indice, variante: 0, tipo: 'venta', cantidad: 1 });
    productos.push({ nombre, categoria, ubicacion, variantes });
  }

  return { seed, productos, movimientos };
}

/** Totales del plan, para el veredicto y la salida de la demo. */
export function resumenDemo(catalogo: DemoCatalogo): {
  productos: number;
  variantes: number;
  fotos: number;
  movimientos: number;
} {
  const variantes = catalogo.productos.reduce((total, producto) => total + producto.variantes.length, 0);
  const fotos = catalogo.productos.reduce(
    (total, producto) =>
      total + producto.variantes.reduce((suma, variante) => suma + variante.fotos, 0),
    0,
  );
  return {
    productos: catalogo.productos.length,
    variantes,
    fotos,
    movimientos: catalogo.movimientos.length,
  };
}
