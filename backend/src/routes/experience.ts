import { Router } from 'express';
import {
  actividadSchema,
  experiencePutSchema,
  presetSchema,
  type ExperienciaApi,
} from '@stocky/shared';
import type { AppDeps } from '../deps';
import { apiError } from '../errors';
import { requireSession } from '../auth/middleware';

function sessionIdOf(req: { header(name: string): string | undefined }, deps: AppDeps): string | null {
  return req.header(deps.config.presetSessionHeader) ?? null;
}

function experienciaActual(deps: AppDeps, sessionId: string | null): ExperienciaApi {
  return {
    nivel: deps.experience.nivelEfectivo(sessionId),
    promocion: deps.experience.getPromocion(),
    actividad: deps.experience.getActividad(),
    flags: deps.experience.flags(sessionId),
  };
}

/**
 * F8 — niveles de experiencia.
 *
 * El nivel persistente vive en `configuracion` y solo lo escribe la sesión
 * elevada. El preset por `x-session-id` es efímero: no toca el persistente ni
 * deja rastro en el historial, y expira al cerrar sesión. La actividad acumula
 * los contadores de P1 y puede promover de forma automática.
 */
export function experienceRouter(deps: AppDeps): Router {
  const router = Router();

  router.use('/experience', requireSession);

  router.get('/experience', (req, res) => {
    res.status(200).json(experienciaActual(deps, sessionIdOf(req, deps)));
  });

  // Elevada por la matriz de 00 §3; el handler repite la guarda por defensa.
  router.put('/experience', async (req, res) => {
    const body = experiencePutSchema.parse(req.body ?? {});
    await deps.experience.cambiarNivel(body.nivel, {
      origen: 'selector_autorizado',
      rol: 'administracion',
      nota: body.nota ?? null,
    });
    res.status(200).json(experienciaActual(deps, sessionIdOf(req, deps)));
  });

  router.put('/experience/preset', (req, res) => {
    const body = presetSchema.parse(req.body ?? {});
    const sessionId = sessionIdOf(req, deps);
    if (!sessionId) {
      throw apiError(
        'VALIDACION',
        `falta la cabecera ${deps.config.presetSessionHeader} para fijar el preset`,
      );
    }
    deps.experience.setPreset(sessionId, body.nivel);
    res.status(200).json({
      preset: body.nivel,
      nivel: deps.experience.nivelEfectivo(sessionId),
      flags: deps.experience.flags(sessionId),
    });
  });

  router.get('/experience/history', async (_req, res) => {
    res.status(200).json({ historial: await deps.experience.historial(20) });
  });

  router.post('/experience/activity', async (req, res) => {
    const body = actividadSchema.parse(req.body ?? {});
    const { actividad, promovido } = await deps.experience.registrarActividad(body);
    res.status(200).json({
      actividad,
      nivel: deps.experience.nivelEfectivo(sessionIdOf(req, deps)),
      promovido,
      promocion: deps.experience.getPromocion(),
    });
  });

  return router;
}
