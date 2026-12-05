import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { apiError } from '../errors';
import { requireSession } from '../auth/middleware';
import type { AppDeps } from '../deps';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

export interface StoredPhoto {
  id: string;
  token: string;
  bytes: Buffer;
  mime: string;
  createdAt: Date;
}

/**
 * `GET /files/:token` exists only with R2_MODE=fake. The token is opaque so it
 * never exposes a foto id or an R2 key (F4). Live mode does not mount the route.
 */
export class MemoryPhotoStore {
  private readonly byToken = new Map<string, StoredPhoto>();

  async create(bytes: Buffer, mime: string): Promise<StoredPhoto> {
    const photo: StoredPhoto = {
      id: randomUUID(),
      token: randomUUID(),
      bytes,
      mime,
      createdAt: new Date(),
    };
    this.byToken.set(photo.token, photo);
    return photo;
  }

  getByToken(token: string): StoredPhoto | null {
    return this.byToken.get(token) ?? null;
  }
}

export function fotosRouter(_deps: AppDeps, store: MemoryPhotoStore): Router {
  const router = Router();

  router.post('/fotos', requireSession, upload.single('photo'), async (req, res) => {
    const file = req.file;
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw apiError('IMAGEN_INVALIDA', 'foto requerida');
    }
    const photo = await store.create(file.buffer, file.mimetype || 'application/octet-stream');
    res.status(201).json({ foto_id: photo.id, url: `/files/${photo.token}` });
  });

  return router;
}

export function filesRouter(store: MemoryPhotoStore): Router {
  const router = Router();

  router.get('/files/:token', (req, res) => {
    const raw = req.params.token;
    const token = Array.isArray(raw) ? raw[0] : raw;
    const photo = token ? store.getByToken(token) : null;
    if (!photo) {
      res.status(404).json({ code: 'NO_ENCONTRADO', request_id: req.request_id });
      return;
    }
    res.setHeader('Content-Type', photo.mime);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(photo.bytes);
  });

  return router;
}
