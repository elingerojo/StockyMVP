import { Router } from 'express';
import {
  LOTE_ITEM_ERROR_CODES_REINTENTABLES,
  OPERACIONES_LOTE,
  loteCapturaPayloadSchema,
  loteCreateSchema,
  loteEfectoPayloadSchema,
  type LoteApi,
  type LoteItemApi,
  type LoteProgresoEvento,
} from '@stocky/shared';
import type { AppDeps } from '../deps';
import { apiError } from '../errors';
import { requireSession } from '../auth/middleware';
import { sesionElevada } from '../auth/types';
import type { LoteItemRecord, LoteRecord } from '../repos/types';

export function loteApi(lote: LoteRecord): LoteApi {
  return {
    ...lote,
    confirmado_en: lote.confirmado_en ? lote.confirmado_en.toISOString() : null,
    creado_en: lote.creado_en.toISOString(),
    actualizado_en: lote.actualizado_en.toISOString(),
  };
}

export function loteItemApi(item: LoteItemRecord): LoteItemApi {
  return {
    id: item.id,
    lote_id: item.lote_id,
    client_item_id: item.client_item_id,
    estado: item.estado,
    operacion: item.operacion,
    payload: item.payload,
    resultado: item.resultado,
    error_code: item.error_code,
    intentos: item.intentos,
    proximo_intento_en: item.proximo_intento_en.toISOString(),
    creado_en: item.creado_en.toISOString(),
    actualizado_en: item.actualizado_en.toISOString(),
  };
}

export function progresoDe(lote: LoteRecord): LoteProgresoEvento {
  return {
    lote_id: lote.id,
    estado: lote.estado,
    total: lote.total,
    procesados: lote.procesados,
    exitosos: lote.exitosos,
    fallidos: lote.fallidos,
    actualizado_en: lote.actualizado_en.toISOString(),
  };
}

function paramId(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) throw apiError('NO_ENCONTRADO');
  return raw;
}

/** `POST /lotes` 202, lectura, items, SSE y control del lote (F6.5). */
export function lotesRouter(deps: AppDeps): Router {
  const router = Router();

  router.post('/lotes', requireSession, async (req, res) => {
    const raw = (req.body ?? {}) as Record<string, unknown>;
    // El esquema marca LOTE_NO_CONFIRMADO; el sobre estable lo traduce antes.
    if (raw.tipo === 'efectos' && !raw.confirmado_en) {
      throw apiError('LOTE_NO_CONFIRMADO', 'efectos exige confirmado_en');
    }
    const body = loteCreateSchema.parse(raw);

    // Nivel de experiencia: no es credencial, pero limita lo disponible (D34).
    if (!deps.experience.flags(req.header(deps.config.presetSessionHeader)).puede_lote) {
      throw apiError('NIVEL_INSUFICIENTE', 'el nivel actual no habilita lotes');
    }
    if (body.items.length > deps.config.loteMaxItems) {
      throw apiError(
        'LOTE_DEMASIADO_GRANDE',
        `maximo ${deps.config.loteMaxItems} items por lote`,
      );
    }
    const vistos = new Set<string>();
    for (const item of body.items) {
      if (vistos.has(item.client_item_id)) {
        throw apiError('VALIDACION', 'client_item_id repetido en el lote');
      }
      vistos.add(item.client_item_id);
    }

    if (body.tipo === 'capturas') {
      for (const item of body.items) {
        if (!loteCapturaPayloadSchema.safeParse(item.payload).success) {
          throw apiError('VALIDACION', 'item de capturas exige foto_id');
        }
      }
    } else {
      for (const item of body.items) {
        const operacion = item.payload.operacion;
        if (
          typeof operacion !== 'string' ||
          !(OPERACIONES_LOTE as readonly string[]).includes(operacion)
        ) {
          // D13: fuera del conjunto se rechaza antes de crear filas.
          throw apiError('OPERACION_NO_PERMITIDA', 'operacion fuera del conjunto de lotes');
        }
        if (!loteEfectoPayloadSchema.safeParse(item.payload).success) {
          throw apiError('VALIDACION', `payload invalido para ${operacion}`);
        }
      }
      if (body.lote_origen_id) {
        const origen = await deps.lotes.get(body.lote_origen_id);
        if (!origen || origen.tipo !== 'capturas') {
          throw apiError('REFERENCIA_INEXISTENTE', 'lote_origen_id invalido');
        }
      }
    }

    const credencial = req.sesion && sesionElevada(req.sesion) ? 'elevada' : 'dispositivo';
    const result = await deps.lotes.create({
      tipo: body.tipo,
      clientLoteId: body.client_lote_id,
      confirmadoEn: body.confirmado_en ? new Date(body.confirmado_en) : null,
      loteOrigenId: body.lote_origen_id ?? null,
      credencial,
      items: body.items.map((item) => ({
        client_item_id: item.client_item_id,
        payload: item.payload,
      })),
    });

    // I19: repetir el client_lote_id devuelve el original sin fusionar contenido.
    res.status(202).json({
      lote_id: result.lote.id,
      estado: result.lote.estado,
      total: result.lote.total,
    });
  });

  router.get('/lotes', requireSession, async (req, res) => {
    const rawLimit = Number(req.query.limit ?? 50);
    const limit = Number.isFinite(rawLimit) ? Math.min(200, Math.max(1, rawLimit)) : 50;
    const lotes = await deps.lotes.list(limit);
    res.status(200).json({ lotes: lotes.map(loteApi) });
  });

  router.get('/lotes/:id/eventos', requireSession, async (req, res) => {
    const id = paramId(req.params.id);
    const lote = await deps.lotes.get(id);
    if (!lote) throw apiError('NO_ENCONTRADO');

    res.status(200);
    res.set({
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();

    const enviar = (evento: LoteProgresoEvento): void => {
      res.write(`event: lote\ndata: ${JSON.stringify(evento)}\n\n`);
    };

    // Primer evento: el estado vigente, para que un cliente que llega tarde no
    // dependa de que ocurra otro cambio.
    enviar(progresoDe(lote));
    const unsubscribe = await deps.loteEvents.subscribe(id, enviar);
    const latido = setInterval(() => {
      res.write(`: latido\n\n`);
    }, deps.config.sseHeartbeatMs);

    const cerrar = (): void => {
      clearInterval(latido);
      unsubscribe();
    };
    req.on('close', cerrar);
    req.on('aborted', cerrar);
  });

  router.get('/lotes/:id/items', requireSession, async (req, res) => {
    const id = paramId(req.params.id);
    const lote = await deps.lotes.get(id);
    if (!lote) throw apiError('NO_ENCONTRADO');
    const items = await deps.lotes.items(id);
    res.status(200).json({ lote_id: id, items: items.map(loteItemApi) });
  });

  router.get('/lotes/:id', requireSession, async (req, res) => {
    const id = paramId(req.params.id);
    const lote = await deps.lotes.get(id);
    if (!lote) throw apiError('NO_ENCONTRADO');
    res.status(200).json({ lote: loteApi(lote) });
  });

  router.post('/lotes/:id/reintentar', requireSession, async (req, res) => {
    const id = paramId(req.params.id);
    const result = await deps.lotes.reintentar(id, [...LOTE_ITEM_ERROR_CODES_REINTENTABLES]);
    if (!result) throw apiError('NO_ENCONTRADO');
    res.status(200).json({ lote: loteApi(result.lote), reintentados: result.reintentados });
  });

  router.post('/lotes/:id/cancelar', requireSession, async (req, res) => {
    const id = paramId(req.params.id);
    const result = await deps.lotes.cancelar(id);
    if (!result) throw apiError('NO_ENCONTRADO');
    res.status(200).json({ lote: loteApi(result.lote), omitidos: result.omitidos });
  });

  return router;
}
