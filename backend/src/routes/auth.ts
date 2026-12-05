import { Router } from 'express';
import { elevarSchema, enrolarSchema, invitacionSchema } from '@stocky/shared';
import type { AppConfig } from '../config';
import { apiError } from '../errors';
import { requireElevation, requireSession } from '../auth/middleware';
import type { SessionStore } from '../auth/types';
import { verifyPin } from '../auth/tokens';
import type { ExperienceService } from '../experience';

function cookieOptions(config: AppConfig) {
  // __Host- prefix obriga a Secure y Path=/ (03 §5.1). Local browser cookie
  // persistence over http is a known dev-only limitation; tests inspect the header.
  return {
    httpOnly: true,
    secure: true,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: config.sessionTtlDias * 24 * 3600 * 1000,
  };
}

export function authRouter(
  store: SessionStore,
  config: AppConfig,
  experience?: ExperienceService,
): Router {
  const router = Router();

  // Public: the invitation token is the credential.
  router.post('/auth/enrolar', async (req, res) => {
    // Without a token there is nothing to consume: this is 401, not a 422.
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!rawToken) {
      throw apiError('INVITACION_INVALIDA');
    }
    const body = enrolarSchema.parse(req.body);
    const invitacion = await store.consumirInvitacion(body.token);
    if (!invitacion) {
      throw apiError('INVITACION_INVALIDA');
    }
    const etiqueta = body.etiqueta.trim() || invitacion.etiqueta;
    const sesion = await store.createSesion(etiqueta, config.sessionTtlDias);
    res.cookie(config.cookieName, sesion.token, cookieOptions(config));
    res.status(201).json({
      sesion: {
        id: sesion.id,
        etiqueta,
        expira_en: sesion.expira_en,
      },
    });
  });

  router.use(requireSession);

  router.post('/auth/elevar', async (req, res) => {
    if (!req.sesion) throw apiError('NO_AUTENTICADO');
    const body = elevarSchema.parse(req.body);
    if (!verifyPin(body.pin, config.adminPinHash)) {
      throw apiError('CREDENCIAL_INVALIDA');
    }
    const elevadaHasta = await store.elevar(req.sesion.id, config.elevacionMin);
    if (!elevadaHasta) throw apiError('NO_AUTENTICADO');
    res.status(200).json({ elevada_hasta: elevadaHasta });
  });

  router.post('/auth/salir', async (req, res) => {
    if (!req.sesion) throw apiError('NO_AUTENTICADO');
    // El preset de sesión expira al cerrar sesión; el nivel persistente queda.
    experience?.limpiarPreset(req.header(config.presetSessionHeader));
    await store.revocar(req.sesion.id);
    res.clearCookie(config.cookieName, { path: '/' });
    res.status(200).json({ ok: true });
  });

  router.get('/auth/sesion', (req, res) => {
    if (!req.sesion) throw apiError('NO_AUTENTICADO');
    res.status(200).json({
      sesion: {
        id: req.sesion.id,
        etiqueta: req.sesion.etiqueta,
        elevada_hasta: req.sesion.elevada_hasta,
        expira_en: req.sesion.expira_en,
      },
    });
  });

  router.post('/auth/invitaciones', requireElevation, async (req, res) => {
    const body = invitacionSchema.parse(req.body);
    const invitacion = await store.createInvitacion(body.etiqueta, config.invitacionTtlHoras);
    res.status(201).json({
      invitacion: {
        id: invitacion.id,
        token: invitacion.token,
        etiqueta: invitacion.etiqueta,
        expira_en: invitacion.expira_en,
      },
    });
  });

  router.get('/auth/dispositivos', requireElevation, async (_req, res) => {
    const dispositivos = await store.listDispositivos();
    res.status(200).json({
      dispositivos: dispositivos.map((sesion) => ({
        id: sesion.id,
        etiqueta: sesion.etiqueta,
        ultimo_uso_en: sesion.ultimo_uso_en,
        creada_en: sesion.creada_en,
        elevada_hasta: sesion.elevada_hasta,
      })),
    });
  });

  router.delete('/auth/dispositivos/:id', requireElevation, async (req, res) => {
    const raw = req.params.id;
    const id = Array.isArray(raw) ? raw[0] : raw;
    if (!id) throw apiError('NO_ENCONTRADO');
    const sesion = await store.getSesion(id);
    if (!sesion) throw apiError('NO_ENCONTRADO');
    await store.revocar(id);
    res.status(200).json({ ok: true });
  });

  return router;
}
