import { Router } from 'express';
import {
  categoriaCreateSchema,
  ubicacionCreateSchema,
  unidadCreateSchema,
} from '@stocky/shared';
import type { AppDeps } from '../deps';
import { requireElevation, requireSession } from '../auth/middleware';

/**
 * Catálogos operativos (F4). Categorías y ubicaciones nacen del uso y su alta
 * va con la sesión de dispositivo; las unidades son configuración y exigen
 * elevación. La categoría default `por-definir` siempre está disponible.
 */
export function catalogosRouter(deps: AppDeps): Router {
  const router = Router();

  router.get('/categorias', requireSession, async (_req, res) => {
    res.status(200).json({ categorias: await deps.catalogRepo.listCategorias() });
  });

  router.post('/categorias', requireSession, async (req, res) => {
    const body = categoriaCreateSchema.parse(req.body ?? {});
    const categoria = await deps.catalogRepo.findOrCreateCategoria(body.nombre);
    res.status(201).json({ categoria });
  });

  router.get('/unidades', requireSession, async (_req, res) => {
    res.status(200).json({ unidades: await deps.catalogRepo.listUnidades() });
  });

  router.post('/unidades', requireSession, requireElevation, async (req, res) => {
    const body = unidadCreateSchema.parse(req.body ?? {});
    const unidad = await deps.catalogRepo.createUnidad(body);
    res.status(201).json({ unidad });
  });

  router.get('/ubicaciones', requireSession, async (_req, res) => {
    res.status(200).json({ ubicaciones: await deps.catalogRepo.listUbicaciones() });
  });

  router.post('/ubicaciones', requireSession, async (req, res) => {
    const body = ubicacionCreateSchema.parse(req.body ?? {});
    const ubicacion = await deps.catalogRepo.createUbicacion(body);
    res.status(201).json({ ubicacion });
  });

  return router;
}
