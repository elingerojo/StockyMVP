import { ErrorHandler, Injectable } from "@angular/core";

/**
 * F9 — Sentry del navegador sin SDK.
 *
 * Un solo proyecto (`service: web`), con `environment` y sin PII. El DSN se
 * inyecta como `<meta name="sentry-dsn">`; si está vacío no se inicializa nada
 * y `captureException` es un no-op. Las imágenes y los vectores nunca salen del
 * dispositivo: la redacción corta Blob/ArrayBuffer y arreglos numéricos largos.
 */

interface SentryWebConfig {
  dsn: string;
  environment: string;
  service: string;
  release?: string;
}

export interface SentryWebReporter {
  readonly enabled: boolean;
  captureException(error: unknown, extra?: Record<string, unknown>): string | null;
}

const CLAVE_SENSIBLE = /(token|password|authorization|secret|dsn|database_url|cookie)/i;
const CLAVE_PROHIBIDA = /^(request|response|body|headers|foto|photo|imagen|image)$/i;

function valorSeguro(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[PROFUNDIDAD_MAXIMA]";
  if (value === null || value === undefined) return value;
  if (value instanceof Blob) return `[BINARIO ${value.size} bytes]`;
  if (value instanceof ArrayBuffer) return `[BINARIO ${value.byteLength} bytes]`;
  if (ArrayBuffer.isView(value)) return `[BINARIO ${value.byteLength} bytes]`;
  if (typeof value === "string") return value.slice(0, 400);
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    if (value.length >= 32 && value.every((item) => typeof item === "number")) {
      return `[VECTOR ${value.length} dimensiones]`;
    }
    return value.slice(0, 20).map((item) => valorSeguro(item, depth + 1));
  }
  const salida: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (CLAVE_PROHIBIDA.test(key)) continue;
    salida[key] = CLAVE_SENSIBLE.test(key) ? "[REDACTADO]" : valorSeguro(item, depth + 1);
  }
  return salida;
}

function meta(name: string): string {
  if (typeof document === "undefined") return "";
  return document.querySelector(`meta[name="${name}"]`)?.getAttribute("content")?.trim() ?? "";
}

function parseDsn(dsn: string): { url: string; publicKey: string } | null {
  if (!dsn) return null;
  try {
    const parsed = new URL(dsn);
    const segments = parsed.pathname.split("/").filter((part) => part.length > 0);
    const projectId = segments.at(-1) ?? "";
    if (!parsed.username || !projectId) return null;
    const prefix = segments.slice(0, -1).join("/");
    // La autenticacion viaja en la query, no en `x-sentry-auth`: asi el navegador
    // evita el preflight CORS y el envio es un simple POST de texto.
    const query =
      `?sentry_version=7&sentry_key=${encodeURIComponent(parsed.username)}` +
      "&sentry_client=stocky-web/1.0.0";
    return {
      publicKey: parsed.username,
      url: `${parsed.protocol}//${parsed.host}/${prefix ? `${prefix}/` : ""}api/${projectId}/envelope/${query}`,
    };
  } catch {
    return null;
  }
}

function uuid(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }
}

function esLocal(): boolean {
  if (typeof location === "undefined") return false;
  return location.hostname === "localhost" || location.hostname === "127.0.0.1";
}

export function crearSentryWeb(config?: Partial<SentryWebConfig>): SentryWebReporter {
  const resuelto: SentryWebConfig = {
    dsn: config?.dsn ?? meta("sentry-dsn"),
    // Local se distingue por hostname; el despliegue actual es `dev`.
    environment:
      config?.environment ?? (esLocal() ? "local" : meta("sentry-environment") || "dev"),
    service: config?.service ?? "web",
    release: config?.release ?? undefined,
  };
  const parsed = parseDsn(resuelto.dsn);
  if (!parsed) return { enabled: false, captureException: () => null };

  return {
    enabled: true,
    captureException(error, extra = {}) {
      const eventId = uuid();
      const message = error instanceof Error ? error.message : String(error ?? "error");
      const event = {
        event_id: eventId,
        timestamp: new Date().toISOString(),
        platform: "javascript",
        level: "error",
        environment: resuelto.environment,
        ...(resuelto.release ? { release: resuelto.release } : {}),
        tags: { service: resuelto.service, environment: resuelto.environment },
        exception: {
          values: [
            {
              type: error instanceof Error ? error.name : "Error",
              value: message.slice(0, 400),
            },
          ],
        },
        extra: valorSeguro(extra),
        sdk: { name: "stocky.sentry.web", version: "1.0.0" },
      };
      const body = [
        JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString() }),
        JSON.stringify({ type: "event" }),
        JSON.stringify(event),
      ].join("\n");
      void fetch(parsed.url, {
        method: "POST",
        headers: { "content-type": "text/plain;charset=UTF-8" },
        body,
      }).catch(() => undefined);
      return eventId;
    },
  };
}

/** Reporter compartido por el handler de Angular y los eventos globales. */
export const sentryWeb = crearSentryWeb();

@Injectable()
export class SentryErrorHandler implements ErrorHandler {
  handleError(error: unknown): void {
    sentryWeb.captureException(error, { route: typeof location !== "undefined" ? location.pathname : "" });
  }
}
