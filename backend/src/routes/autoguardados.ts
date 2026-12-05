import { Router } from 'express';
import {
  autoguardadoCreateSchema,
  autoguardadoPatchSchema,
  type AutoguardadoApi,
} from '@stocky/shared';
import type { AppDeps } from '../deps';
import { apiError } from '../errors';
import { requireSession } from '../auth/middleware';
import type { AutoguardadoRecord } from '../repos/autoguardado';

function toApi(record: AutoguardadoRecord): AutoguardadoApi {
  return {
    id: record.id,
    payload: record.payload,
    foto_ids: record.foto_ids,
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
    res.status(200).json({ autoguardados: rows.map(toApi) });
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
