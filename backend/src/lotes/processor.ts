import {
  PRESENTACION_VERSION,
  esLoteItemErrorCode,
  loteCapturaPayloadSchema,
  loteEfectoPayloadSchema,
  type LoteItemErrorCode,
} from '@stocky/shared';
import type { AppDeps } from '../deps';
import { apiError, isApiError } from '../errors';
import { decide } from '../decision/engine';
import { DECISION_PARAMETERS } from '../decision/parameters';
import { discardCopies, prepareAnalyses } from '../catalog/prepare';
import type { LoteItemRecord, LoteRecord } from '../repos/types';

/**
 * Un ítem de lote produjo un efecto o una captura, o bien quedo omitido por
 * replay idempotente. `OMITIDO` nunca es un error (00 §9).
 */
export type LoteItemOutcome =
  | { estado: 'OK'; resultado: unknown }
  | { estado: 'OMITIDO'; resultado: unknown };

export class LoteItemFallo extends Error {
  readonly code: LoteItemErrorCode;

  constructor(code: LoteItemErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'LoteItemFallo';
    this.code = code;
  }
}

/** Traduce el fallo al codigo cerrado del item (D30). */
export function codigoDeFallo(error: unknown): LoteItemErrorCode {
  if (error instanceof LoteItemFallo) return error.code;
  if (isApiError(error)) {
    if (esLoteItemErrorCode(error.code)) return error.code;
  }
  // Un fallo no reconocido se trata como transitorio: se reintenta y, agotados
  // los intentos, queda `ERROR` con este mismo codigo. Nunca inventa uno.
  return 'BLOQUEO_TRANSITORIO';
}

function resumenMovimiento(row: {
  id: string;
  sku_id: string;
  tipo: string;
  cantidad: number;
  signo: number;
  client_movimiento_id: string;
  creado_en: Date;
}) {
  return {
    movimiento_id: row.id,
    sku_id: row.sku_id,
    tipo: row.tipo,
    cantidad: row.cantidad,
    signo: row.signo,
    client_movimiento_id: row.client_movimiento_id,
    creado_en: row.creado_en.toISOString(),
  };
}

/** Captura de una foto ya subida (`payload.foto_id`); no recibe binarios. */
async function procesarCaptura(
  deps: AppDeps,
  lote: LoteRecord,
  item: LoteItemRecord,
  requestId: string,
): Promise<LoteItemOutcome> {
  const parsed = loteCapturaPayloadSchema.safeParse(item.payload);
  if (!parsed.success) throw new LoteItemFallo('REFERENCIA_INEXISTENTE', 'payload invalido');

  // Replay idempotente: la captura ya existe para este `client_item_id`.
  const existente = await deps.captureRepo.findByClientId(item.client_item_id);
  if (existente) {
    return {
      estado: 'OMITIDO',
      resultado: {
        captura_id: existente.id,
        salida: existente.salida,
        motivo: existente.motivo,
      },
    };
  }

  const foto = await deps.catalogRepo.getFoto(parsed.data.foto_id);
  if (!foto) throw new LoteItemFallo('REFERENCIA_INEXISTENTE', 'foto inexistente');
  const object = await deps.storage.get(foto.bucket_key);
  if (!object) throw new LoteItemFallo('REFERENCIA_INEXISTENTE', 'objeto de foto inexistente');

  await deps.modelPair.ensure();
  const analysis = await deps.vision.analyze({ bytes: object.bytes, mime: object.mime });
  if (!analysis.calidad.aceptable) {
    throw new LoteItemFallo('IMAGEN_INVALIDA', 'calidad insuficiente');
  }

  const neighbors = await deps.candidateRepo.search(analysis.embedding, analysis.colorLab, {
    categoriaId: parsed.data.categoria_id ?? null,
    topK: DECISION_PARAMETERS.topK,
    topVecinosPorNivel: DECISION_PARAMETERS.topVecinosPorNivel,
  });
  const decision = decide({
    embedding: analysis.embedding,
    colorLab: analysis.colorLab,
    neighbors,
  });

  const skuPropuesto =
    decision.salida === 'E0_V'
      ? decision.candidatos.find((candidato) => candidato.nivel === 'SKU')?.id ?? null
      : null;

  const capture = await deps.captureRepo.create({
    client_captura_id: item.client_item_id,
    sku_id: skuPropuesto,
    decision: decision.decision,
    motivo: decision.motivo,
    salida: decision.salida,
    embedding: analysis.embedding,
    color_lab: analysis.colorLab,
    scores: decision.candidatos,
    metricas: decision.metricas,
    foto_id: parsed.data.foto_id,
    parametros_version: DECISION_PARAMETERS.version,
    presentacion_version: PRESENTACION_VERSION,
    latencia_ms: { vision: null, busqueda: null, decision: null, total: null },
    lote_item_id: item.id,
  });

  return {
    estado: 'OK',
    resultado: {
      captura_id: capture.id,
      lote_id: lote.id,
      decision: capture.decision,
      motivo: capture.motivo,
      salida: capture.salida,
      presentacion_version: capture.presentacion_version,
      candidatos: capture.scores,
      metricas: capture.metricas,
      parametros_version: capture.parametros_version,
    },
  };
}

async function resolverCategoria(
  deps: AppDeps,
  categoriaId: string | undefined,
  categoriaNombre: string | undefined,
): Promise<string> {
  if (categoriaId) {
    const found = await deps.catalogRepo.getCategoria(categoriaId);
    if (!found) throw new LoteItemFallo('REFERENCIA_INEXISTENTE', 'categoria inexistente');
    return found.id;
  }
  if (categoriaNombre) return (await deps.catalogRepo.findOrCreateCategoria(categoriaNombre)).id;
  return (await deps.catalogRepo.defaultCategoria()).id;
}

async function resolverUbicaciones(
  deps: AppDeps,
  ids: readonly string[],
  nombres: readonly string[],
): Promise<string[]> {
  const resueltas: string[] = [];
  for (const id of ids) {
    const found = await deps.catalogRepo.getUbicacion(id);
    if (!found) throw new LoteItemFallo('REFERENCIA_INEXISTENTE', 'ubicacion inexistente');
    resueltas.push(found.id);
  }
  for (const nombre of nombres) {
    resueltas.push((await deps.catalogRepo.findOrCreateUbicacion(nombre)).id);
  }
  return [...new Set(resueltas)];
}

async function procesarEfecto(
  deps: AppDeps,
  _lote: LoteRecord,
  item: LoteItemRecord,
  requestId: string,
): Promise<LoteItemOutcome> {
  const parsed = loteEfectoPayloadSchema.safeParse(item.payload);
  if (!parsed.success) {
    throw new LoteItemFallo('REFERENCIA_INEXISTENTE', 'payload de efecto invalido');
  }
  const payload = parsed.data;

  switch (payload.operacion) {
    case 'movimiento': {
      const previo = await deps.inventoryRepo.findMovementByClientId(payload.client_movimiento_id);
      if (previo) {
        return { estado: 'OMITIDO', resultado: resumenMovimiento(previo) };
      }
      const result = await deps.inventoryRepo.registerMovement(payload);
      return {
        estado: 'OK',
        resultado: { ...resumenMovimiento(result.movement), stock: result.stock },
      };
    }

    case 'alta_rapida': {
      const unidadId = payload.sku.unidad_id
        ? (await deps.catalogRepo.getUnidad(payload.sku.unidad_id))?.id
        : (await deps.catalogRepo.defaultUnidad()).id;
      if (!unidadId) throw new LoteItemFallo('REFERENCIA_INEXISTENTE', 'unidad inexistente');
      const categoriaId = await resolverCategoria(
        deps,
        payload.categoria_id,
        payload.categoria_nombre,
      );
      const ubicacionIds = await resolverUbicaciones(
        deps,
        payload.sku.ubicacion_ids,
        payload.ubicacion_nombres,
      );
      const prepared = await prepareAnalyses(deps, payload.foto_ids, requestId);
      try {
        if (payload.producto_id) {
          const producto = await deps.catalogRepo.getProducto(payload.producto_id);
          if (!producto) throw new LoteItemFallo('REFERENCIA_INEXISTENTE', 'producto inexistente');
          if (producto.estado_catalogo === 'ARCHIVADO') {
            throw new LoteItemFallo('REFERENCIA_INEXISTENTE', 'producto archivado');
          }
          const result = await deps.catalogRepo.addSku({
            productoId: payload.producto_id,
            sku: {
              codigo: payload.sku.codigo ?? null,
              atributos: payload.sku.atributos,
              precio: payload.sku.precio ?? null,
              costo_referencia: payload.sku.costo_referencia ?? null,
              unidadId,
              colorHex: payload.sku.color_hex ?? null,
              ubicacionIds,
            },
            analyses: prepared.analyses,
          });
          return { estado: 'OK', resultado: result };
        }
        const result = await deps.catalogRepo.createProducto({
          nombre: payload.nombre,
          descripcion: payload.descripcion ?? null,
          categoriaId,
          promoverSiCompleto: false,
          sku: {
            codigo: payload.sku.codigo ?? null,
            atributos: payload.sku.atributos,
            precio: payload.sku.precio ?? null,
            costo_referencia: payload.sku.costo_referencia ?? null,
            unidadId,
            colorHex: payload.sku.color_hex ?? null,
            ubicacionIds,
          },
          analyses: prepared.analyses,
        });
        return { estado: 'OK', resultado: result };
      } catch (error) {
        await discardCopies(deps, prepared.copiedKeys);
        throw error;
      }
    }

    case 'promover': {
      const result = await deps.catalogRepo.promoteSku(payload.sku_id);
      return { estado: 'OK', resultado: result };
    }

    case 'archivar': {
      const result = await deps.catalogRepo.archiveSku(payload.sku_id);
      return { estado: 'OK', resultado: result };
    }

    case 'feedback': {
      const capture = await deps.captureRepo.get(payload.captura_id);
      if (!capture) throw new LoteItemFallo('REFERENCIA_INEXISTENTE', 'captura inexistente');
      const feedback = await deps.captureRepo.addFeedback({
        captura_id: payload.captura_id,
        resultado: payload.resultado,
        sku_id: payload.sku_id ?? null,
        nota: payload.nota ?? null,
      });
      return {
        estado: 'OK',
        resultado: { feedback_id: feedback.id, resultado: feedback.resultado },
      };
    }

    default: {
      // Una operacion fuera de D13 no deberia haber llegado a la cola.
      throw apiError('OPERACION_NO_PERMITIDA');
    }
  }
}

/**
 * Procesa un item reclamado. Efectos solo cuando el lote los admite (I20) y
 * siempre con la credencial de servicio, sin contexto de operador (I28).
 */
export async function procesarItemLote(
  deps: AppDeps,
  lote: LoteRecord,
  item: LoteItemRecord,
  requestId: string,
): Promise<LoteItemOutcome> {
  if (lote.tipo === 'capturas') {
    return procesarCaptura(deps, lote, item, requestId);
  }
  return procesarEfecto(deps, lote, item, requestId);
}
