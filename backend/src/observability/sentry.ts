import { randomUUID } from 'node:crypto';
import type { AppConfig } from '../config';
import { redactForLog, redactText } from './redact';

/**
 * F9 — Sentry sin SDK.
 *
 * El contrato de la fase pide un solo proyecto, tags `service` y `environment`,
 * `request_id` como etiqueta y scrubbing de PII, sin imágenes ni vectores. Un
 * cliente HTTP mínimo sobre el endpoint de envelopes cumple eso sin sumar una
 * dependencia pesada ni exponer el DSN en el bundle del navegador.
 *
 * Sin `SENTRY_DSN` no se inicializa nada: `enabled` es falso y `captureException`
 * es un no-op, que es lo que la aceptación 1 verifica junto al envío.
 */

export interface SentryEventContext {
  request_id?: string;
  route?: string;
  method?: string;
  status?: number;
  tags?: Record<string, string>;
  extra?: Record<string, unknown>;
}

export interface SentryReporter {
  readonly enabled: boolean;
  /** Envía el evento y devuelve su `event_id`; `null` si Sentry está apagado. */
  captureException(error: unknown, context?: SentryEventContext): string | null;
}

export interface ParsedDsn {
  url: string;
  publicKey: string;
  projectId: string;
}

type FetchLike = typeof fetch;

/** Acepta el DSN público de Sentry; cualquier otra forma se ignora. */
export function parseDsn(dsn: string | null | undefined): ParsedDsn | null {
  if (!dsn || dsn.trim() === '') return null;
  let parsed: URL;
  try {
    parsed = new URL(dsn.trim());
  } catch {
    return null;
  }
  const user = parsed.username;
  const segments = parsed.pathname.split('/').filter((part) => part.length > 0);
  const projectId = segments.at(-1) ?? '';
  if (!user || projectId === '') return null;
  const prefix = segments.slice(0, -1).join('/');
  const base = `${parsed.protocol}//${parsed.host}`;
  const url = `${base}/${prefix ? `${prefix}/` : ''}api/${projectId}/envelope/`;
  return { url, publicKey: user, projectId };
}

/** Claves que jamás acompañan un evento: petición, respuesta, foto o vector. */
const CLAVES_PROHIBIDAS = new Set([
  'request',
  'response',
  'req',
  'res',
  'body',
  'headers',
  'foto',
  'photo',
  'imagen',
  'image',
]);

function extraSeguro(extra: Record<string, unknown> | undefined): Record<string, unknown> {
  const limpio = redactForLog(extra ?? {});
  for (const key of Object.keys(limpio)) {
    if (CLAVES_PROHIBIDAS.has(key.toLowerCase())) delete limpio[key];
  }
  return limpio;
}

function nombreError(error: unknown): { type: string; value: string } {
  if (error instanceof Error) {
    return { type: error.name || 'Error', value: redactText(error.message) };
  }
  if (typeof error === 'string') return { type: 'Error', value: redactText(error) };
  return { type: 'Error', value: 'error desconocido' };
}

/**
 * Construye el evento que se envía. Es puro y exportado para que las pruebas
 * puedan comprobar que ningún campo sensible, imagen o vector sale del proceso.
 */
export function buildSentryEvent(
  error: unknown,
  config: Pick<AppConfig, 'sentryEnvironment' | 'sentryService' | 'sentryRelease'>,
  context: SentryEventContext = {},
  eventId: string = randomUUID(),
): Record<string, unknown> {
  const { type, value } = nombreError(error);
  return {
    event_id: eventId,
    timestamp: new Date().toISOString(),
    platform: 'node',
    level: 'error',
    environment: config.sentryEnvironment,
    ...(config.sentryRelease ? { release: config.sentryRelease } : {}),
    ...(context.route ? { transaction: context.route } : {}),
    tags: {
      service: config.sentryService,
      environment: config.sentryEnvironment,
      ...(context.request_id ? { request_id: context.request_id } : {}),
      ...(context.method ? { method: context.method } : {}),
      ...(context.status !== undefined ? { status: String(context.status) } : {}),
      ...(context.tags ?? {}),
    },
    exception: { values: [{ type, value }] },
    // `extra` pasa por la misma redacción que los logs: sin fotos ni vectores.
    extra: extraSeguro(context.extra),
    sdk: { name: 'stocky.sentry.http', version: '1.0.0' },
  };
}

function envelopeBody(event: Record<string, unknown>): string {
  return [
    JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString() }),
    JSON.stringify({ type: 'event' }),
    JSON.stringify(event),
  ].join('\n');
}

export function createSentry(
  config: Pick<
    AppConfig,
    'sentryDsn' | 'sentryEnvironment' | 'sentryService' | 'sentryRelease'
  >,
  fetchImpl: FetchLike = fetch,
): SentryReporter {
  const parsed = parseDsn(config.sentryDsn);
  if (!parsed) {
    return { enabled: false, captureException: () => null };
  }

  return {
    enabled: true,
    captureException(error, context = {}) {
      const event = buildSentryEvent(error, config, context);
      const body = envelopeBody(event);
      // Envío asíncrono: un fallo de Sentry nunca debe tumbar la respuesta.
      void fetchImpl(parsed.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-sentry-envelope',
          'x-sentry-auth': `Sentry sentry_version=7, sentry_key=${parsed.publicKey}, sentry_client=stocky/1.0.0`,
        },
        body,
      }).catch(() => undefined);
      return String(event.event_id);
    },
  };
}
