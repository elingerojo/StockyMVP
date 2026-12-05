import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import type { FotoUploadResponse } from '@stocky/shared';
import { apiError } from '../errors';
import { requireSession } from '../auth/middleware';
import type { AppDeps } from '../deps';
import { stripMetadata, sha256Hex } from '../media/metadata';
import { decodeFileToken, encodeFileToken } from '../media/tokens';
import { shelfKey } from '../storage';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

/**
 * `POST /fotos` (F4): escribe una fila de `fotos` con `permanente = false` bajo
 * `tmp/`. Devuelve un `foto_id` y una url; con `R2_MODE=live` la url es firmada
 * y `GET /files/:token` no se monta. Los metadatos se eliminan antes de guardar.
 */
export function fotosRouter(deps: AppDeps): Router {
  const router = Router();

  router.post('/fotos', requireSession, upload.single('photo'), async (req, res) => {
    const file = req.file;
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw apiError('IMAGEN_INVALIDA', 'foto requerida');
    }
    const mime = file.mimetype || 'application/octet-stream';
    if (!mime.startsWith('image/')) {
      throw apiError('IMAGEN_INVALIDA', 'se esperaba una imagen');
    }

    const clean = stripMetadata(file.buffer);
    const fotoId = randomUUID();
    const key = shelfKey(deps.config.r2Prefix, 'tmp', fotoId);

    // Si el almacenamiento falla no queda fila; la tarea 4 no deja huerfanos.
    await deps.storage.put(key, clean, mime);

    let foto;
    try {
      foto = await deps.catalogRepo.createFoto({
        bucket_key: key,
        mime,
        bytes: clean.length,
        hash_sha256: sha256Hex(clean),
      });
    } catch (error) {
      await deps.storage.delete(key).catch(() => undefined);
      throw error;
    }

    const url =
      deps.config.r2Mode === 'fake'
        ? `/files/${encodeFileToken(foto.id, deps.config.filesTokenSecret)}`
        : await deps.storage.url(foto.bucket_key);

    const body: FotoUploadResponse = { foto_id: foto.id, url };
    res.status(201).json(body);
  });

  return router;
}

/**
 * `GET /files/:token` solo existe con `R2_MODE=fake` (F4). El token es opaco:
 * no expone `fotos.id` ni la clave de R2, y se resuelve contra la fila para que
 * un pixel retirado deje de servirse.
 */
export function filesRouter(deps: AppDeps): Router {
  const router = Router();

  router.get('/files/:token', async (req, res) => {
    const raw = req.params.token;
    const token = Array.isArray(raw) ? raw[0] : raw;
    const fotoId = token ? decodeFileToken(token, deps.config.filesTokenSecret) : null;
    if (!fotoId) {
      res.status(404).json({ code: 'NO_ENCONTRADO', request_id: req.request_id });
      return;
    }
    const foto = await deps.catalogRepo.getFoto(fotoId);
    if (!foto) {
      res.status(404).json({ code: 'NO_ENCONTRADO', request_id: req.request_id });
      return;
    }
    const object = await deps.storage.get(foto.bucket_key);
    if (!object) {
      res.status(404).json({ code: 'NO_ENCONTRADO', request_id: req.request_id });
      return;
    }
    res.setHeader('Content-Type', object.mime);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(object.bytes);
  });

  return router;
}
