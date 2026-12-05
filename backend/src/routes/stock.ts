import { Router } from 'express';
import { movimientoCreateSchema, type MovimientoApi } from '@stocky/shared';
import type { AppDeps } from '../deps';
import { requireSession } from '../auth/middleware';
import type { MovementRow } from '../repos/types';

/** El movimiento guarda el precio del momento; la fecha viaja en ISO 8601. */
export function movimientoApi(row: MovementRow): MovimientoApi {
  return {
    ...row,
    creado_en: row.creado_en.toISOString(),
  };
}

/**
 * Libro de stock (F5). `POST /movimientos` es idempotente por
 * `client_movimiento_id`: el replay devuelve el movimiento original con el
 * stock actual y nunca escribe una segunda fila.
 */
export function stockRouter(deps: AppDeps): Router {
  const router = Router();

  router.post('/movimientos', requireSession, async (req, res) => {
    const body = movimientoCreateSchema.parse(req.body ?? {});
    const existing = await deps.inventoryRepo.findMovementByClientId(body.client_movimiento_id);
    const result = await deps.inventoryRepo.registerMovement(body);
    res.status(existing ? 200 : 201).json({
      movimiento: movimientoApi(result.movement),
      stock: result.stock,
    });
  });

  return router;
}
