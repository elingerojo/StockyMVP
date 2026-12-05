import { createHash } from 'node:crypto';

export interface AppConfig {
  nodeEnv: string;
  port: number;
  databaseUrl: string | null;
  r2Mode: 'fake' | 'live';
  /** Prefijo de ambiente dentro del bucket (`dev/` en dev, vacío en producción). */
  r2Prefix: string;
  r2Bucket: string | null;
  r2Endpoint: string | null;
  r2AccessKeyId: string | null;
  r2SecretAccessKey: string | null;
  r2PublicBaseUrl: string | null;
  /** Clave HMAC del token opaco de `GET /files/:token`; nunca es la de sesión. */
  filesTokenSecret: string;
  visionMode: 'fake' | 'live';
  authMode: 'fake' | 'sesion';
  cookieName: string;
  sessionTtlDias: number;
  elevacionMin: number;
  invitacionTtlHoras: number;
  /** SHA-256 of ADMIN_PIN. The plan compares against a hash; the raw pin never leaves config. */
  adminPinHash: string | null;
  corsOrigins: string[];
  loteMaxItems: number;
  capturaRetencionDias: number;
  /** F6.5: ritmo del latido SSE y espera del worker cuando la cola esta vacia. */
  sseHeartbeatMs: number;
  workerPollMs: number;
  /** Un item `PROCESANDO` mas viejo que esto vuelve a `PENDIENTE` (lease). */
  workerLeaseSeg: number;
  /** Consumidores concurrentes; el plan fija 1–2 (00 §9). */
  workerConcurrency: number;
  /** Intentos maximos de un codigo reintentable antes de quedar `ERROR`. */
  workerMaxIntentos: number;
  /** Retencion de lotes cerrados; no toca capturas ni movimientos (F7). */
  loteRetencionDias: number;
  visionUrl: string | null;
  /** Timeout por intento contra `/internal/embed`; cubre el despertar de vision. */
  visionTimeoutMs: number;
  presetSessionHeader: string;
}

function readInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readMode(value: string | undefined, fallback: 'fake' | 'live'): 'fake' | 'live' {
  return value === 'live' ? 'live' : value === 'fake' ? 'fake' : fallback;
}

function readOrigins(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

function readText(value: string | undefined): string | null {
  return value !== undefined && value.trim() !== '' ? value.trim() : null;
}

/** Normaliza el prefijo de R2: vacío o terminado en `/`. */
function readPrefix(value: string | undefined): string {
  const raw = value?.trim() ?? '';
  if (raw === '') return '';
  return raw.endsWith('/') ? raw : `${raw}/`;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const adminPin = env.ADMIN_PIN;
  const adminPinHash = adminPin && adminPin.trim() !== '' ? sha256(adminPin) : null;
  return {
    nodeEnv: env.NODE_ENV ?? 'development',
    port: readInt(env.PORT, 3000),
    databaseUrl: env.DATABASE_URL && env.DATABASE_URL.trim() !== '' ? env.DATABASE_URL : null,
    r2Mode: readMode(env.R2_MODE, 'fake'),
    r2Prefix: readPrefix(env.R2_PREFIX),
    r2Bucket: readText(env.R2_BUCKET),
    r2Endpoint: readText(env.R2_ENDPOINT),
    r2AccessKeyId: readText(env.R2_ACCESS_KEY_ID),
    r2SecretAccessKey: readText(env.R2_SECRET_ACCESS_KEY),
    r2PublicBaseUrl: readText(env.R2_PUBLIC_BASE_URL),
    // El token de archivos no usa la cookie: es HMAC con un secreto propio.
    filesTokenSecret: readText(env.FILES_TOKEN_SECRET) ?? adminPinHash ?? 'stocky-dev-files',
    visionMode: readMode(env.VISION_MODE, 'fake'),
    authMode: env.AUTH_MODE === 'sesion' ? 'sesion' : 'fake',
    cookieName: env.SESSION_COOKIE_NAME ?? '__Host-sesion',
    sessionTtlDias: readInt(env.SESSION_TTL_DIAS, 365),
    elevacionMin: readInt(env.ELEVACION_MIN, 15),
    invitacionTtlHoras: readInt(env.INVITACION_TTL_HORAS, 72),
    adminPinHash,
    corsOrigins: readOrigins(env.CORS_ORIGIN),
    loteMaxItems: readInt(env.LOTE_MAX_ITEMS, 5),
    capturaRetencionDias: readInt(env.CAPTURA_RETENCION_DIAS, 30),
    sseHeartbeatMs: readInt(env.SSE_HEARTBEAT_MS, 15_000),
    workerPollMs: readInt(env.WORKER_POLL_MS, 1_000),
    workerLeaseSeg: readInt(env.WORKER_LEASE_SEG, 120),
    workerConcurrency: readInt(env.WORKER_CONCURRENCY, 1),
    workerMaxIntentos: readInt(env.WORKER_MAX_INTENTOS, 3),
    loteRetencionDias: readInt(env.LOTE_RETENCION_DIAS, 30),
    visionUrl: env.VISION_URL && env.VISION_URL.trim() !== '' ? env.VISION_URL : null,
    visionTimeoutMs: readInt(env.VISION_TIMEOUT_MS, 30_000),
    presetSessionHeader: env.PRESET_SESSION_HEADER ?? 'x-session-id',
  };
}
