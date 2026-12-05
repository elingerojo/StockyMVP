import { Router } from 'express';
import { purgaSchema } from '@stocky/shared';
import type { AppDeps } from '../deps';
import { requireElevation, requireSession } from '../auth/middleware';
import { runPurge } from '../maintenance/purge';

/**
 * F7 — operación elevada. `POST /maintenance/purge` corre el mismo barrido que
 * `npm run purge`; el modo `informe` recorre las reglas y no escribe nada.
 */
export function maintenanceRouter(deps: AppDeps): Router {
  const router = Router();

  router.post('/maintenance/purge', requireSession, requireElevation, async (req, res) => {
    const body = purgaSchema.parse(req.body ?? {});
    const report = await runPurge(deps.db, deps.storage, deps.config, {
      apply: body.modo === 'aplicar',
      incluirHuerfanos: body.incluir_huerfanos,
      limiteTmp: body.limite_tmp,
    });
    res.status(200).json(report);
  });

  return router;
}
