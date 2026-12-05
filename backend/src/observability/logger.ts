import { redactForLog, redactText, redactValue } from './redact';

export type LogLevel = 'info' | 'warn' | 'error';

/**
 * F9 — log JSON de una línea. `event` es un nombre estable y corto; los campos
 * pasan por `redactForLog`, así que una imagen, un vector o un token nunca
 * llegan a stdout. Se escribe directo al stream para no recursar si el console
 * global quedó envuelto por `installRedactingConsole`.
 */
export function logJson(
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {},
): void {
  const linea = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event: redactText(event),
    ...redactForLog(fields),
  });
  const stream = level === 'info' ? process.stdout : process.stderr;
  stream.write(`${linea}\n`);
}

interface ConsoleLike {
  log: (...args: unknown[]) => void;
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
  debug: (...args: unknown[]) => void;
}

const MARCA = Symbol.for('stocky.console.redactado');

/**
 * Envuelve el console global para que cualquier log de terceros pase por la
 * misma redacción. Idempotente: llamarlo dos veces no duplica envoltorios.
 */
export function installRedactingConsole(target: ConsoleLike = console): void {
  const marcado = target as ConsoleLike & { [MARCA]?: boolean };
  if (marcado[MARCA]) return;

  const metodos = ['log', 'info', 'warn', 'error', 'debug'] as const;
  for (const metodo of metodos) {
    const original = target[metodo].bind(target);
    target[metodo] = (...args: unknown[]) => {
      original(
        ...args.map((value) => (typeof value === 'string' ? redactText(value) : redactValue(value))),
      );
    };
  }
  marcado[MARCA] = true;
}
