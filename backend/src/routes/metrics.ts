import { Router } from 'express';
import type { MetricasLatenciaResponse } from '@stocky/shared';
import type { AppDeps } from '../deps';
import { requireElevation, requireSession } from '../auth/middleware';
import { httpLatency } from '../metrics/http-latency';

/**
 * F3/F7: con que frecuencia y con que latencia se ejerce la inferencia.
 *
 * La fuente de `por_etapa` es la propia fila de `capturas.latencia_ms`, que se
 * escribe una vez por captura. No hay cuota ni contador aparte: contar
 * inferencias por dia es contar capturas con la etapa `vision`. `por_ruta` sale
 * del registro en memoria del proceso `api` (`httpLatencyMiddleware`), que es
 * suficiente porque el plan fija una sola instancia.
 */
interface EtapaRow {
  etapa: string;
  n: number;
  p50: number | string | null;
  p95: number | string | null;
}

interface DiaRow {
  dia: string;
  n: number | string;
}

const ETAPAS_SQL = `
  SELECT k AS etapa,
         count(*)::int AS n,
         percentile_cont(0.5) WITHIN GROUP (
           ORDER BY (c.latencia_ms ->> k)::double precision
         ) AS p50,
         percentile_cont(0.95) WITHIN GROUP (
           ORDER BY (c.latencia_ms ->> k)::double precision
         ) AS p95
    FROM capturas c
    CROSS JOIN LATERAL jsonb_object_keys(c.latencia_ms) AS k
   WHERE c.latencia_ms IS NOT NULL
     AND jsonb_typeof(c.latencia_ms -> k) = 'number'
   GROUP BY k
   ORDER BY k`;

const INFERENCIAS_SQL = `
  SELECT to_char(date_trunc('day', creado_en), 'YYYY-MM-DD') AS dia,
         count(*)::int AS n
    FROM capturas
   WHERE latencia_ms ? 'vision'
   GROUP BY 1
   ORDER BY 1 DESC
   LIMIT 90`;

function num(value: number | string | null): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function metricsRouter(deps: AppDeps): Router {
  const router = Router();

  router.get('/metrics/latencies', requireSession, requireElevation, async (_req, res) => {
    const porRuta = httpLatency.snapshot();
    if (!deps.db) {
      const body: MetricasLatenciaResponse = {
        modo: 'fake',
        por_etapa: [],
        por_ruta: porRuta,
        inferencias_por_dia: [],
      };
      res.status(200).json(body);
      return;
    }

    const [etapas, dias] = await Promise.all([
      deps.db.query<EtapaRow>(ETAPAS_SQL),
      deps.db.query<DiaRow>(INFERENCIAS_SQL),
    ]);

    const body: MetricasLatenciaResponse = {
      modo: 'postgres',
      por_etapa: etapas.rows.map((row) => ({
        etapa: row.etapa,
        n: Number(row.n),
        p50: num(row.p50),
        p95: num(row.p95),
      })),
      por_ruta: porRuta,
      inferencias_por_dia: dias.rows.map((row) => ({
        dia: row.dia,
        n: Number(row.n),
      })),
    };
    res.status(200).json(body);
  });

  return router;
}
