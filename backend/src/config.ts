import { createHash } from 'node:crypto';

export interface AppConfig {
  nodeEnv: string;
  port: number;
  databaseUrl: string | null;
  r2Mode: 'fake' | 'live';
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

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const adminPin = env.ADMIN_PIN;
  return {
    nodeEnv: env.NODE_ENV ?? 'development',
    port: readInt(env.PORT, 3000),
    databaseUrl: env.DATABASE_URL && env.DATABASE_URL.trim() !== '' ? env.DATABASE_URL : null,
    r2Mode: readMode(env.R2_MODE, 'fake'),
    visionMode: readMode(env.VISION_MODE, 'fake'),
    authMode: env.AUTH_MODE === 'sesion' ? 'sesion' : 'fake',
    cookieName: env.SESSION_COOKIE_NAME ?? '__Host-sesion',
    sessionTtlDias: readInt(env.SESSION_TTL_DIAS, 365),
    elevacionMin: readInt(env.ELEVACION_MIN, 15),
    invitacionTtlHoras: readInt(env.INVITACION_TTL_HORAS, 72),
    adminPinHash: adminPin && adminPin.trim() !== '' ? sha256(adminPin) : null,
    corsOrigins: readOrigins(env.CORS_ORIGIN),
    loteMaxItems: readInt(env.LOTE_MAX_ITEMS, 5),
    capturaRetencionDias: readInt(env.CAPTURA_RETENCION_DIAS, 30),
    visionUrl: env.VISION_URL && env.VISION_URL.trim() !== '' ? env.VISION_URL : null,
    visionTimeoutMs: readInt(env.VISION_TIMEOUT_MS, 30_000),
    presetSessionHeader: env.PRESET_SESSION_HEADER ?? 'x-session-id',
  };
}
