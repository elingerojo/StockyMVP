import { randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import {
  productoCreateSchema,
  productoMergeSchema,
  productoPatchSchema,
  skuCreateSchema,
  skuListQuerySchema,
  skuPatchSchema,
  type ProductoCreateInput,
  type SkuCreateInput,
} from '@stocky/shared';
import type { AppDeps } from '../deps';
import { apiError } from '../errors';
import { requireElevation, requireSession } from '../auth/middleware';
import { graduateKey } from '../storage';
import type { ReferenceAnalysis, SkuListRow } from '../repos/types';

function paramId(value: string | string[] | undefined, code: 'NO_ENCONTRADO' = 'NO_ENCONTRADO'): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) throw apiError(code);
  return raw;
}

function requestId(req: Request): string {
  return req.request_id;
}

async function resolveCategoria(
  deps: AppDeps,
  categoriaId: string | undefined,
  categoriaNombre: string | undefined,
): Promise<string> {
  if (categoriaId) {
    const found = await deps.catalogRepo.getCategoria(categoriaId);
    if (!found) throw apiError('REFERENCIA_INEXISTENTE', 'categoria inexistente');
    return found.id;
  }
  if (categoriaNombre) {
    return (await deps.catalogRepo.findOrCreateCategoria(categoriaNombre)).id;
  }
  return (await deps.catalogRepo.defaultCategoria()).id;
}

async function resolveUbicaciones(
  deps: AppDeps,
  ids: readonly string[],
  nombres: readonly string[],
): Promise<string[]> {
  const resolved: string[] = [];
  for (const id of ids) {
    const found = await deps.catalogRepo.getUbicacion(id);
    if (!found) throw apiError('REFERENCIA_INEXISTENTE', 'ubicacion inexistente');
    resolved.push(found.id);
  }
  for (const nombre of nombres) {
    resolved.push((await deps.catalogRepo.findOrCreateUbicacion(nombre)).id);
  }
  return [...new Set(resolved)];
}

async function resolveUnidad(deps: AppDeps, unidadId: string | undefined): Promise<string> {
  if (unidadId) {
    const found = await deps.catalogRepo.getUnidad(unidadId);
    if (!found) throw apiError('REFERENCIA_INEXISTENTE', 'unidad inexistente');
    return found.id;
  }
  return (await deps.catalogRepo.defaultUnidad()).id;
}

interface PreparedAnalyses {
  analyses: ReferenceAnalysis[];
  copiedKeys: string[];
}

/**
 * Cada foto se analiza una vez con el par activo y se gradúa a `catalogo/`
 * antes de la transacción. Si algo falla, las copias se retiran: no queda
 * producto, sku, foto ni referencia huérfanos.
 */
async function prepareAnalyses(
  deps: AppDeps,
  req: Request,
  fotoIds: readonly string[],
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
    console.error(`[${requestId(req)}] alta: ${(error as Error).message}`);
    await discardCopies(deps, copiedKeys);
    throw error;
  }
  return { analyses, copiedKeys };
}

async function discardCopies(deps: AppDeps, keys: readonly string[]): Promise<void> {
  for (const key of keys) {
    await deps.storage.delete(key).catch(() => undefined);
  }
}

/** `POST /productos` y `POST /productos/:id/skus` (F4). */
export function productosRouter(deps: AppDeps): Router {
  const router = Router();

  router.post('/productos', requireSession, async (req, res) => {
    const body: ProductoCreateInput = productoCreateSchema.parse(req.body ?? {});
    const categoriaId = await resolveCategoria(deps, body.categoria_id, body.categoria_nombre);
    const unidadId = await resolveUnidad(deps, body.sku.unidad_id);
    const ubicacionIds = await resolveUbicaciones(
      deps,
      body.sku.ubicacion_ids,
      body.ubicacion_nombres,
    );

    const prepared = await prepareAnalyses(deps, req, body.foto_ids);
    try {
      const result = await deps.catalogRepo.createProducto({
        nombre: body.nombre,
        descripcion: body.descripcion ?? null,
        categoriaId,
        promoverSiCompleto: true,
        sku: {
          codigo: body.sku.codigo ?? null,
          atributos: body.sku.atributos,
          precio: body.sku.precio ?? null,
          costo_referencia: body.sku.costo_referencia ?? null,
          unidadId,
          colorHex: body.sku.color_hex ?? null,
          ubicacionIds,
        },
        analyses: prepared.analyses,
      });
      res.status(201).json(result);
    } catch (error) {
      await discardCopies(deps, prepared.copiedKeys);
      throw error;
    }
  });

  router.post('/productos/:id/skus', requireSession, async (req, res) => {
    const productoId = paramId(req.params.id);
    const product = await deps.catalogRepo.getProducto(productoId);
    if (!product) throw apiError('REFERENCIA_INEXISTENTE', 'producto inexistente');
    if (product.estado_catalogo === 'ARCHIVADO') throw apiError('PRODUCTO_ARCHIVADO');

    const body: SkuCreateInput = skuCreateSchema.parse({
      ...(req.body ?? {}),
      producto_id: productoId,
    });
    const unidadId = await resolveUnidad(deps, body.unidad_id);
    const ubicacionIds = await resolveUbicaciones(
      deps,
      body.ubicacion_ids,
      body.ubicacion_nombres,
    );
    const prepared = await prepareAnalyses(deps, req, body.foto_ids);
    try {
      const result = await deps.catalogRepo.addSku({
        productoId,
        sku: {
          codigo: body.codigo ?? null,
          atributos: body.atributos,
          precio: body.precio ?? null,
          costo_referencia: body.costo_referencia ?? null,
          unidadId,
          colorHex: body.color_hex ?? null,
          ubicacionIds,
        },
        analyses: prepared.analyses,
      });
      res.status(201).json(result);
    } catch (error) {
      await discardCopies(deps, prepared.copiedKeys);
      throw error;
    }
  });

  // La misma alta de variante existe sin el id en la ruta (superficie §9).
  router.post('/skus', requireSession, async (req, res) => {
    const body: SkuCreateInput = skuCreateSchema.parse(req.body ?? {});
    const product = await deps.catalogRepo.getProducto(body.producto_id);
    if (!product) throw apiError('REFERENCIA_INEXISTENTE', 'producto inexistente');
    if (product.estado_catalogo === 'ARCHIVADO') throw apiError('PRODUCTO_ARCHIVADO');

    const unidadId = await resolveUnidad(deps, body.unidad_id);
    const ubicacionIds = await resolveUbicaciones(
      deps,
      body.ubicacion_ids,
      body.ubicacion_nombres,
    );
    const prepared = await prepareAnalyses(deps, req, body.foto_ids);
    try {
      const result = await deps.catalogRepo.addSku({
        productoId: body.producto_id,
        sku: {
          codigo: body.codigo ?? null,
          atributos: body.atributos,
          precio: body.precio ?? null,
          costo_referencia: body.costo_referencia ?? null,
          unidadId,
          colorHex: body.color_hex ?? null,
          ubicacionIds,
        },
        analyses: prepared.analyses,
      });
      res.status(201).json(result);
    } catch (error) {
      await discardCopies(deps, prepared.copiedKeys);
      throw error;
    }
  });

  /**
   * Edición ligera de un SKU (F4 adelanta lo que F5 formaliza). Solo permite
   * completar un borrador: imágenes y campos ligeros. `codigo`, `producto_id` y
   * los vectores son identidad y responden `422 IDENTITY_IMMUTABLE`.
   */
  router.patch('/skus/:id', requireSession, requireElevation, async (req, res) => {
    const skuId = paramId(req.params.id);
    const body = skuPatchSchema.parse(req.body ?? {});
    const raw = body as Record<string, unknown>;
    for (const key of ['codigo', 'producto_id', 'color_lab', 'embedding']) {
      if (key in raw) {
        throw apiError('IDENTITY_IMMUTABLE', `${key} no se edita`);
      }
    }

    const sku = await deps.catalogRepo.getSkuDetail(skuId);
    if (!sku) throw apiError('REFERENCIA_INEXISTENTE');
    if (body.foto_ids && body.foto_ids.length > 0 && sku.estado_catalogo !== 'BORRADOR') {
      throw apiError('IDENTITY_IMMUTABLE', 'un SKU ACTIVO no cambia sus imagenes');
    }
    if (body.unidad_id) {
      const stock = await deps.inventoryRepo.stockOf(skuId);
      if (stock !== 0) throw apiError('VALIDACION', 'la unidad solo cambia con stock 0');
    }

    const unidadId = body.unidad_id ? await resolveUnidad(deps, body.unidad_id) : undefined;
    const prepared = body.foto_ids?.length
      ? await prepareAnalyses(deps, req, body.foto_ids)
      : { analyses: [] as ReferenceAnalysis[], copiedKeys: [] as string[] };
    try {
      const result = await deps.catalogRepo.patchSku(skuId, {
        precio: body.precio,
        costoReferencia: body.costo_referencia,
        atributos: body.atributos,
        unidadId,
        colorHex: body.color_hex,
        analyses: prepared.analyses,
      });
      res.status(200).json(result);
    } catch (error) {
      await discardCopies(deps, prepared.copiedKeys);
      throw error;
    }
  });

  router.post('/skus/:id/promover', requireSession, async (req, res) => {
    const skuId = paramId(req.params.id);
    const result = await deps.catalogRepo.promoteSku(skuId);
    res.status(200).json(result);
  });

  // -------------------------------------------------------------------------
  // F5 — consulta, edición ligera y ciclo de catálogo
  // -------------------------------------------------------------------------

  /** Completa el stock derivado de una lista de SKU (vista `stock_sku`). */
  async function conStock(rows: readonly SkuListRow[]) {
    const stock = await deps.inventoryRepo.stockOfMany(rows.map((row) => row.id));
    return rows.map((row) => ({ ...row, stock: stock.get(row.id) ?? 0 }));
  }

  router.get('/skus', requireSession, async (req, res) => {
    const query = skuListQuerySchema.parse(req.query);
    const { items, total } = await deps.catalogRepo.listSkus({
      q: query.q ?? null,
      categoriaId: query.categoria_id ?? null,
      productoId: query.producto_id ?? null,
      estadoCatalogo: query.estado_catalogo ?? null,
      estadoCicloVida: query.estado_ciclo_vida ?? null,
      limit: query.limit,
      offset: query.offset,
    });
    res.status(200).json({
      items: await conStock(items),
      total,
      limit: query.limit,
      offset: query.offset,
    });
  });

  router.get('/skus/:id', requireSession, async (req, res) => {
    const skuId = paramId(req.params.id);
    const ficha = await deps.catalogRepo.getSkuFicha(skuId);
    if (!ficha) throw apiError('REFERENCIA_INEXISTENTE');
    const [stock, movimientos, capturas] = await Promise.all([
      deps.inventoryRepo.stockOf(skuId),
      deps.inventoryRepo.listMovements(skuId, 20),
      deps.captureRepo.listBySku(skuId, 10),
    ]);
    res.status(200).json({
      ...ficha,
      stock,
      movimientos: movimientos.map((movimiento) => ({
        ...movimiento,
        creado_en: movimiento.creado_en.toISOString(),
      })),
      capturas: capturas.map((captura) => ({
        captura_id: captura.id,
        decision: captura.decision,
        motivo: captura.motivo,
        salida: captura.salida,
        creado_en: captura.creado_en.toISOString(),
      })),
    });
  });

  /** Archivar retira sin borrar y avisa si el stock no es 0 (00 §9). */
  router.post('/skus/:id/archivar', requireSession, async (req, res) => {
    const skuId = paramId(req.params.id);
    const result = await deps.catalogRepo.archiveSku(skuId);
    const stock = await deps.inventoryRepo.stockOf(skuId);
    res.status(200).json({ ...result, stock });
  });

  router.get('/productos', requireSession, requireElevation, async (_req, res) => {
    res.status(200).json(await deps.catalogRepo.listProductos());
  });

  router.get('/productos/:id', requireSession, async (req, res) => {
    const productoId = paramId(req.params.id);
    const detalle = await deps.catalogRepo.getProductoDetalle(productoId);
    if (!detalle) throw apiError('REFERENCIA_INEXISTENTE', 'producto inexistente');
    res.status(200).json({
      producto: detalle.producto,
      skus: await conStock(detalle.skus),
    });
  });

  /** `PATCH /productos/:id` toca nombre, descripción y categoría, nada más. */
  router.patch('/productos/:id', requireSession, requireElevation, async (req, res) => {
    const productoId = paramId(req.params.id);
    const body = productoPatchSchema.parse(req.body ?? {});
    if (body.categoria_id === null) {
      const producto = await deps.catalogRepo.getProducto(productoId);
      if (!producto) throw apiError('REFERENCIA_INEXISTENTE', 'producto inexistente');
      if (producto.estado_catalogo === 'ACTIVO') {
        throw apiError('VALIDACION', 'un producto ACTIVO exige categoria');
      }
    } else if (body.categoria_id) {
      const categoria = await deps.catalogRepo.getCategoria(body.categoria_id);
      if (!categoria) throw apiError('REFERENCIA_INEXISTENTE', 'categoria inexistente');
    }
    const producto = await deps.catalogRepo.patchProducto(productoId, {
      nombre: body.nombre,
      descripcion: body.descripcion,
      categoriaId: body.categoria_id,
    });
    res.status(200).json({ producto });
  });

  /** Merge: solo con elevación; reasigna SKU y conserva sus referencias. */
  router.post('/productos/:id/merge', requireSession, requireElevation, async (req, res) => {
    const productoId = paramId(req.params.id);
    const body = productoMergeSchema.parse(req.body ?? {});
    const result = await deps.catalogRepo.mergeProductos(productoId, body.fusionar_ids);
    res.status(200).json(result);
  });

  /** Archivar el producto arrastra sus SKU `ACTIVO` en la misma transacción. */
  router.post('/productos/:id/archivar', requireSession, requireElevation, async (req, res) => {
    const productoId = paramId(req.params.id);
    res.status(200).json(await deps.catalogRepo.archiveProducto(productoId));
  });

  /** Reactivar el padre no reactiva sus variantes. */
  router.post('/productos/:id/reactivar', requireSession, requireElevation, async (req, res) => {
    const productoId = paramId(req.params.id);
    res.status(200).json({ producto: await deps.catalogRepo.reactivarProducto(productoId) });
  });

  return router;
}
