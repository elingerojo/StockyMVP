import { Router } from 'express';
import type { AppDeps } from '../deps';
import { redactSecrets } from '../env-load';
import { ACTIVE_PAIR_SQL, pairMismatch, type ActivePairRow } from '../vision/pair';

/**
 * Health group: public, status and code only, never data. It is the platform
 * probe, so the session middleware excludes it (03 §5.1).
 */
export function healthRouter(deps: AppDeps): Router {
  const router = Router();
  /** Short commit of the running build, when the platform exposes it (Railway does). */
  const revision = (process.env.RAILWAY_GIT_COMMIT_SHA ?? '').trim().slice(0, 7);

  router.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'api',
      environment: deps.config.nodeEnv,
      ...(revision ? { revision } : {}),
    });
  });

  // TEMPORAL F9: verifica que un error real llega a Sentry en dev. Se retira al cerrar.
  router.get('/health/sentry-test', () => {
    throw new Error(`Sentry dev check ${new Date().toISOString()}`);
  });

  router.get('/health/db', async (_req, res) => {
    if (!deps.db) {
      res.status(200).json({ status: 'ok', mode: 'fake' });
      return;
    }
    try {
      await deps.db.query('SELECT 1');
      res.status(200).json({ status: 'ok' });
    } catch (error) {
      // No secrets in the response, but the platform log needs the reason a 503 happened.
      console.error(
        `[health/db] ${redactSecrets(error instanceof Error ? error.message : String(error))}`,
      );
      res.status(503).json({ status: 'error' });
    }
  });

  router.get('/health/vision', async (_req, res) => {
    const health = await deps.vision.health();
    // `unreachable` means the private link is broken; `not_ready` means it
    // answered and only the models are missing (expected until F3).
    const status = !health.reachable ? 'unreachable' : health.ready ? 'ok' : 'not_ready';
    res
      .status(health.ready ? 200 : 503)
      .json({ status, backend: health.backend, reachable: health.reachable });
  });

  router.get('/health/model-pair', async (_req, res) => {
    const health = await deps.vision.health();
    if (!health.reachable) {
      res.status(503).json({ status: 'unreachable' });
      return;
    }
    if (!health.ready) {
      res.status(503).json({ status: 'not_ready' });
      return;
    }
    // El servicio debe declarar el par que produce; sin par no hay comparacion.
    // En modo fake no existe par real que alinear, asi que la sonda no falla.
    if (!health.modelPair) {
      const fake = deps.config.visionMode !== 'live';
      res.status(fake ? 200 : 503).json({ status: fake ? 'ok' : 'sin_par', modo: 'fake' });
      return;
    }
    if (!deps.db) {
      res.status(200).json({ status: 'ok', par: health.modelPair.nombre, modo: 'fake' });
      return;
    }
    try {
      const result = await deps.db.query<ActivePairRow>(ACTIVE_PAIR_SQL);
      const row = result.rows[0];
      if (!row) {
        res.status(503).json({ status: 'misaligned', campo: 'activo' });
        return;
      }
      const field = pairMismatch(row, health.modelPair);
      if (field) {
        res.status(503).json({ status: 'misaligned', campo: field });
        return;
      }
      res.status(200).json({ status: 'ok', par: health.modelPair.nombre });
    } catch {
      res.status(503).json({ status: 'error' });
    }
  });

  return router;
}
