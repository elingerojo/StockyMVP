import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { ZodError } from 'zod';
import type { AppDeps } from './deps';
import { isApiError } from './errors';
import { corsMiddleware, requestIdMiddleware, sessionMiddleware } from './auth/middleware';
import { createRateLimiter } from './middleware/rate-limit';
import { logJson } from './observability/logger';
import { createSentry } from './observability/sentry';
import { errorDesdeSqlState } from './observability/sqlstate';
import { surfaceMiddleware } from './auth/surface';
import { authRouter } from './routes/auth';
import { healthRouter } from './routes/health';
import { capturasRouter } from './routes/capturas';
import { filesRouter, fotosRouter } from './routes/fotos';
import { catalogosRouter } from './routes/catalogos';
import { productosRouter } from './routes/productos';
import { stockRouter } from './routes/stock';
import { metricsRouter } from './routes/metrics';
import { lotesRouter } from './routes/lotes';
import { maintenanceRouter } from './routes/maintenance';
import { experienceRouter } from './routes/experience';
import { autoguardadosRouter } from './routes/autoguardados';
import { httpLatencyMiddleware } from './metrics/http-latency';

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  const sentry = deps.sentry ?? createSentry(deps.config);

  app.use(requestIdMiddleware());
  // F7: latencia por ruta HTTP para `GET /metrics/latencies`.
  app.use(httpLatencyMiddleware());
  // F9: rate limit por IP antes de tocar la sesión.
  app.use(
    createRateLimiter({
      windowMs: deps.config.rateLimitWindowMs,
      max: deps.config.rateLimitMax,
    }).middleware(),
  );
  app.use(corsMiddleware(deps.config.corsOrigins));
  app.use(express.json({ limit: '1mb' }));
  app.use(sessionMiddleware(deps.sessionStore, deps.config));
  // F1: la matriz de 00 §3 se declara en un solo lugar y falla cerrado.
  app.use(surfaceMiddleware(deps.config));

  app.use(healthRouter(deps));
  app.use('/api/v1', authRouter(deps.sessionStore, deps.config, deps.experience));
  app.use('/api/v1', capturasRouter(deps));
  app.use('/api/v1', fotosRouter(deps));
  app.use('/api/v1', catalogosRouter(deps));
  app.use('/api/v1', productosRouter(deps));
  app.use('/api/v1', stockRouter(deps));
  app.use('/api/v1', lotesRouter(deps));
  app.use('/api/v1', experienceRouter(deps));
  app.use('/api/v1', autoguardadosRouter(deps));
  app.use('/api/v1', metricsRouter(deps));
  app.use('/api/v1', maintenanceRouter(deps));

  // GET /files/:token only exists with R2_MODE=fake (F4).
  if (deps.config.r2Mode === 'fake') {
    app.use(filesRouter(deps));
  } else {
    app.get('/files/:token', (req, res) => {
      res.status(404).json({ code: 'NO_ENCONTRADO', request_id: req.request_id });
    });
  }

  app.use((req, res) => {
    res.status(404).json({ code: 'NO_ENCONTRADO', request_id: req.request_id });
  });

  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (isApiError(error)) {
      res.status(error.status).json({
        code: error.code,
        request_id: req.request_id,
        ...(error.details !== undefined ? { details: error.details } : {}),
      });
      return;
    }
    if (error instanceof ZodError) {
      res.status(422).json({ code: 'VALIDACION', request_id: req.request_id, issues: error.issues });
      return;
    }
    // F9: SQLSTATE se traduce a un code estable antes de caer en 500.
    const sqlError = errorDesdeSqlState(error);
    if (sqlError) {
      logJson('warn', 'sqlstate', {
        request_id: req.request_id,
        method: req.method,
        path: req.path,
        code: sqlError.code,
      });
      res.status(sqlError.status).json({
        code: sqlError.code,
        request_id: req.request_id,
        ...(sqlError.details !== undefined ? { details: sqlError.details } : {}),
      });
      return;
    }
    // Nunca se registra un token, una imagen ni un vector: `logJson` redacta.
    logJson('error', 'unhandled_error', {
      request_id: req.request_id,
      method: req.method,
      path: req.path,
      error,
    });
    sentry.captureException(error, {
      request_id: req.request_id,
      route: `${req.method} ${req.path}`,
      method: req.method,
      status: 500,
      extra: { error },
    });
    res.status(500).json({ code: 'ERROR_INTERNO', request_id: req.request_id });
  });

  return app;
}
