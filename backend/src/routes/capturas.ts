import { Router } from 'express';
import multer from 'multer';
import {
  PRESENTACION_VERSION,
  capturasListQuerySchema,
  drilldownSchema,
  feedbackSchema,
  uuidSchema,
  type Candidato,
  type CapturaAuditoria,
  type CapturaResponse,
  type Flags,
  type Metricas,
  type PendienteTriageApi,
} from '@stocky/shared';
import type { AppDeps } from '../deps';
import { apiError } from '../errors';
import { requireElevation, requireSession } from '../auth/middleware';
import { decide, round4 } from '../decision/engine';
import { DECISION_PARAMETERS } from '../decision/parameters';
import type { CaptureRecord, PendienteTriage } from '../repos/types';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
});

function elapsedMs(startedAt: number): number {
  return Math.max(0, Math.round(Date.now() - startedAt));
}

function roundedMetricas(metricas: Metricas): Metricas {
  return {
    s1: round4(metricas.s1),
    gap: round4(metricas.gap),
    std: round4(metricas.std),
    range: round4(metricas.range),
    parametros_version: metricas.parametros_version,
  };
}

function buildResponse(capture: CaptureRecord, flags: Flags): CapturaResponse {
  return {
    captura_id: capture.id,
    decision: capture.decision,
    motivo: capture.motivo,
    salida: capture.salida,
    presentacion_version: capture.presentacion_version,
    candidatos: (capture.scores as Candidato[]) ?? [],
    metricas: roundedMetricas(capture.metricas),
    flags,
    params: { parametros_version: capture.parametros_version },
  };
}

/** F7: el Top-12 se devuelve auditado, con su `nivel`, y el vector nunca sale. */
function safeCapture(capture: CaptureRecord): CapturaAuditoria {
  return {
    captura_id: capture.id,
    client_captura_id: capture.client_captura_id,
    decision: capture.decision,
    motivo: capture.motivo,
    salida: capture.salida,
    presentacion_version: capture.presentacion_version,
    parametros_version: capture.parametros_version,
    candidatos: (capture.scores as Candidato[]) ?? [],
    metricas: capture.metricas,
    foto_id: capture.foto_id,
    medios_retirados_en: capture.medios_retirados_en?.toISOString() ?? null,
    latencia_ms: (capture.latencia_ms as Record<string, number> | null) ?? null,
    creado_en: capture.creado_en.toISOString(),
  };
}

function safePendiente(pendiente: PendienteTriage): PendienteTriageApi {
  return {
    ...safeCapture(pendiente),
    derivado_en: pendiente.derivado_en.toISOString(),
    antiguedad_dias: pendiente.antiguedad_dias,
    medios_retirados: pendiente.medios_retirados,
    resuelto: pendiente.resuelto,
  };
}

function paramId(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) throw apiError('NO_ENCONTRADO');
  return raw;
}

export function capturasRouter(deps: AppDeps): Router {
  const router = Router();
  // El preset por sesión cambia lo disponible; el nivel persistente es el base.
  const flagsDe = (req: { header(name: string): string | undefined }) =>
    deps.experience.flags(req.header(deps.config.presetSessionHeader));

  router.post('/capturas', requireSession, upload.single('photo'), async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const clientCapturaId =
      typeof body.client_captura_id === 'string' ? body.client_captura_id.trim() : '';
    if (!clientCapturaId) {
      throw apiError('VALIDACION', 'client_captura_id requerido');
    }

    let categoriaId: string | null = null;
    if (typeof body.categoria_id === 'string' && body.categoria_id.trim() !== '') {
      const parsed = uuidSchema.safeParse(body.categoria_id);
      if (!parsed.success) throw apiError('VALIDACION', 'categoria_id invalido');
      categoriaId = parsed.data;
    }

    // A capture is written once; replay returns the same row.
    const existing = await deps.captureRepo.findByClientId(clientCapturaId);
    if (existing) {
      res.status(201).json(buildResponse(existing, flagsDe(req)));
      return;
    }

    const file = req.file;
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw apiError('VALIDACION', 'foto requerida');
    }

    const totalStartedAt = Date.now();

    // F3: el par declarado por vision debe coincidir con la fila activa de
    // modelos_vision antes de gastar inferencia. El request_id queda en el log
    // para poder cruzar el 503 con la peticion que lo provoco.
    try {
      await deps.modelPair.ensure();
    } catch (error) {
      const motivo = error instanceof Error ? error.message : 'par de modelos desalineado';
      console.error(`[${req.request_id}] vision: ${motivo}`);
      throw error;
    }

    const visionStartedAt = Date.now();
    let analysis;
    try {
      analysis = await deps.vision.analyze({
        bytes: file.buffer,
        mime: file.mimetype || 'application/octet-stream',
      });
    } catch (error) {
      const motivo = error instanceof Error ? error.message : 'fallo de vision';
      console.error(`[${req.request_id}] vision: ${motivo}`);
      throw error;
    }
    const visionMs = elapsedMs(visionStartedAt);

    if (!analysis.calidad.aceptable) {
      console.error(`[${req.request_id}] vision: IMAGEN_INVALIDA`);
      throw apiError('IMAGEN_INVALIDA', 'calidad insuficiente');
    }

    const searchStartedAt = Date.now();
    const neighbors = await deps.candidateRepo.search(analysis.embedding, analysis.colorLab, {
      categoriaId,
      topK: DECISION_PARAMETERS.topK,
      topVecinosPorNivel: DECISION_PARAMETERS.topVecinosPorNivel,
    });
    const searchMs = elapsedMs(searchStartedAt);

    const decisionStartedAt = Date.now();
    const decision = decide({
      embedding: analysis.embedding,
      colorLab: analysis.colorLab,
      neighbors,
    });
    const decisionMs = elapsedMs(decisionStartedAt);

    const capture = await deps.captureRepo.create({
      client_captura_id: clientCapturaId,
      decision: decision.decision,
      motivo: decision.motivo,
      salida: decision.salida,
      embedding: analysis.embedding,
      color_lab: analysis.colorLab,
      scores: decision.candidatos,
      metricas: decision.metricas,
      foto_id: null,
      parametros_version: DECISION_PARAMETERS.version,
      presentacion_version: PRESENTACION_VERSION,
      latencia_ms: {
        vision: visionMs,
        busqueda: searchMs,
        decision: decisionMs,
        total: elapsedMs(totalStartedAt),
      },
    });

    // P1: una captura resuelta suma a la actividad; no bloquea la respuesta.
    void deps.experience
      .registrarActividad({ capturas: 1 })
      .catch((error: unknown) => {
        console.error(
          `[${req.request_id}] activity: ${error instanceof Error ? error.message : 'fallo'}`,
        );
      });

    res.status(201).json(buildResponse(capture, flagsDe(req)));
  });

  /**
   * Lectura global (elevada). Con `pendientes=1` devuelve la cola de triage:
   * un pendiente conserva la decisión original y su antigüedad, y la marca de
   * medios retirados cuando el barrido ya borró el pixel (I29, I33).
   */
  router.get('/capturas', requireSession, requireElevation, async (req, res) => {
    const query = capturasListQuerySchema.parse(req.query);
    if (query.pendientes === '1') {
      const pendientes = await deps.captureRepo.listPendientes();
      res.status(200).json({ capturas: pendientes.map(safePendiente) });
      return;
    }
    const captures = await deps.captureRepo.list({
      limit: query.limit,
      decision: query.decision ?? null,
      salida: query.salida ?? null,
      motivo: query.motivo ?? null,
    });
    res.status(200).json({ capturas: captures.map(safeCapture) });
  });

  router.post('/capturas/:id/drilldown', requireSession, async (req, res) => {
    const id = paramId(req.params.id);
    const body = drilldownSchema.parse(req.body ?? {});
    const capture = await deps.captureRepo.get(id);
    if (!capture) throw apiError('NO_ENCONTRADO');
    if (!capture.embedding) {
      throw apiError('REFERENCIA_INEXISTENTE', 'captura sin embedding');
    }

    // Reuse the stored embedding and color: no new inference.
    const neighbors = await deps.candidateRepo.search(capture.embedding, capture.color_lab, {
      categoriaId: body.categoria_id,
      topK: DECISION_PARAMETERS.topK,
      topVecinosPorNivel: DECISION_PARAMETERS.topVecinosPorNivel,
    });
    const decision = decide({
      embedding: capture.embedding,
      colorLab: capture.color_lab,
      neighbors,
    });

    await deps.captureRepo.addDrilldown({
      captura_id: id,
      categoria_id: body.categoria_id,
      decision: decision.decision,
      motivo: decision.motivo,
      candidatos: decision.candidatos,
      metricas: decision.metricas,
      parametros_version: DECISION_PARAMETERS.version,
    });

    res.status(200).json({
      captura_id: id,
      decision: decision.decision,
      motivo: decision.motivo,
      salida: decision.salida,
      presentacion_version: PRESENTACION_VERSION,
      candidatos: decision.candidatos,
      metricas: roundedMetricas(decision.metricas),
      flags: flagsDe(req),
      params: { parametros_version: DECISION_PARAMETERS.version },
    });
  });

  router.post('/capturas/:id/feedback', requireSession, async (req, res) => {
    const id = paramId(req.params.id);
    const body = feedbackSchema.parse(req.body ?? {});
    const capture = await deps.captureRepo.get(id);
    if (!capture) throw apiError('NO_ENCONTRADO');

    const feedback = await deps.captureRepo.addFeedback({
      captura_id: id,
      resultado: body.resultado,
      sku_id: body.sku_id ?? null,
      nota: body.nota ?? null,
    });

    // `derivado` leaves a pending item; it never creates identity.
    res.status(200).json({ ok: true, feedback_id: feedback.id, resultado: feedback.resultado });
  });

  return router;
}
