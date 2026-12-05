import { randomUUID } from 'node:crypto';
import type { AppDeps } from '../deps';
import { apiError } from '../errors';
import { graduateKey } from '../storage';
import type { ReferenceAnalysis } from '../repos/types';

export interface PreparedAnalyses {
  analyses: ReferenceAnalysis[];
  copiedKeys: string[];
}

/**
 * Cada foto se analiza una vez con el par activo y se gradúa a `catalogo/`
 * antes de la transacción. Si algo falla, las copias se retiran: no queda
 * producto, sku, foto ni referencia huérfanos (F4). Lo comparten el alta
 * síncrona y el ítem `alta_rapida` de un lote de efectos (F6.5).
 */
export async function prepareAnalyses(
  deps: AppDeps,
  fotoIds: readonly string[],
  requestId: string,
): Promise<PreparedAnalyses> {
  const analyses: ReferenceAnalysis[] = [];
  const copiedKeys: string[] = [];
  if (fotoIds.length === 0) return { analyses, copiedKeys };

  try {
    await deps.modelPair.ensure();

    for (const fotoId of fotoIds) {
      const foto = await deps.catalogRepo.getFoto(fotoId);
      if (!foto) throw apiError('REFERENCIA_INEXISTENTE', 'foto inexistente');
      const object = await deps.storage.get(foto.bucket_key);
      if (!object) throw apiError('REFERENCIA_INEXISTENTE', 'objeto de foto inexistente');

      const analysis = await deps.vision.analyze({ bytes: object.bytes, mime: object.mime });
      if (!analysis.calidad.aceptable) {
        throw apiError('IMAGEN_INVALIDA', 'calidad insuficiente');
      }

      let catalogoKey: string | null = null;
      if (!foto.permanente) {
        catalogoKey = graduateKey(deps.config.r2Prefix, foto.bucket_key, randomUUID());
        await deps.storage.copy(foto.bucket_key, catalogoKey);
        copiedKeys.push(catalogoKey);
      }

      analyses.push({
        fotoId,
        catalogoKey,
        embedding: analysis.embedding,
        colorLab: analysis.colorLab,
        recorteKey: analysis.recorteKey ?? null,
        calidad: analysis.calidad,
      });
    }
  } catch (error) {
    console.error(`[${requestId}] alta: ${(error as Error).message}`);
    await discardCopies(deps, copiedKeys);
    throw error;
  }
  return { analyses, copiedKeys };
}

export async function discardCopies(deps: AppDeps, keys: readonly string[]): Promise<void> {
  for (const key of keys) {
    await deps.storage.delete(key).catch(() => undefined);
  }
}
