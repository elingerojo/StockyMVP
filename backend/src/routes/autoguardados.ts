import { Router } from 'express';
import {
  autoguardadoCreateSchema,
  autoguardadoPatchSchema,
  depurarFotoIds,
  type AutoguardadoApi,
} from '@stocky/shared';
import type { AppDeps } from '../deps';
import { apiError } from '../errors';
import { requireSession } from '../auth/middleware';
import type { AutoguardadoRecord } from '../repos/autoguardado';

function toApi(
  record: AutoguardadoRecord,
  fotoIds: readonly string[] = record.foto_ids,
): AutoguardadoApi {
  return {
    id: record.id,
    payload: record.payload,
    foto_ids: [...fotoIds],
    estado: record.estado,
    creado_en: record.creado_en.toISOString(),
    actualizado_en: record.actualizado_en.toISOString(),
  };
}

function idOf(value: string | string[] | undefined): string {
  const id = Array.isArray(value) ? value[0] : value;
  if (!id) throw apiError('NO_ENCONTRADO');
  return id;
}

/**
 * F8 — autoguardado del formulario de alta.
 *
 * `autoguardados` guarda `payload` y `foto_ids` del formulario en curso; no es
 * un borrador de catálogo y no participa en identificación ni en stock (D7).
 */
export function autoguardadosRouter(deps: AppDeps): Router {
  const router = Router();

  router.use('/autoguardados', requireSession);

  router.get('/autoguardados', async (_req, res) => {
    const rows = await deps.autoguardado.list(20);
    // D1: un `foto_id` que el barrido de retención ya borró no vuelve al
    // formulario. Se filtra al leer, en una sola consulta, y la fila guardada
    // conserva sus ids: reabrir el alta no se corrompe (I33, D7).
    const pedidas = [...new Set(rows.flatMap((row) => row.foto_ids))];
    const existentes = await deps.catalogRepo.fotosExistentes(pedidas);
    res.status(200).json({
      autoguardados: rows.map((row) => toApi(row, depurarFotoIds(row.foto_ids, existentes))),
    });
  });

  router.post('/autoguardados', async (req, res) => {
    const body = autoguardadoCreateSchema.parse(req.body ?? {});
    const record = await deps.autoguardado.create({
      payload: body.payload,
      foto_ids: body.foto_ids,
    });
    res.status(201).json({ autoguardado: toApi(record) });
  });

  router.patch('/autoguardados/:id', async (req, res) => {
    const body = autoguardadoPatchSchema.parse(req.body ?? {});
    const record = await deps.autoguardado.update(idOf(req.params.id), body);
    if (!record) throw apiError('NO_ENCONTRADO');
    res.status(200).json({ autoguardado: toApi(record) });
  });

  router.delete('/autoguardados/:id', async (req, res) => {
    const removed = await deps.autoguardado.remove(idOf(req.params.id));
    if (!removed) throw apiError('NO_ENCONTRADO');
    res.status(200).json({ ok: true });
  });

  return router;
}
