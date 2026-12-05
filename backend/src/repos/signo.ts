import { apiError } from '../errors';

export type TipoMovimiento = 'entrada' | 'venta' | 'merma' | 'devolucion' | 'ajuste';

/** entrada/devolucion = +1, venta/merma = -1, ajuste = provided sign (default +1). */
export function signoForTipo(tipo: TipoMovimiento, override?: -1 | 1): number {
  switch (tipo) {
    case 'entrada':
    case 'devolucion':
      return 1;
    case 'venta':
    case 'merma':
      return -1;
    case 'ajuste':
      return override ?? 1;
    default:
      throw apiError('VALIDACION', `tipo de movimiento invalido: ${String(tipo)}`);
  }
}
