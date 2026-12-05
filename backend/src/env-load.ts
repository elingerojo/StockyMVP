/**
 * Optionally load a local env file without adding a dependency. Order:
 * `STOCKY_ENV_FILE` (explicit path) if set, otherwise `.env` and `.env.local`.
 * All of them are git-ignored, so a DATABASE_URL there is never versioned or printed.
 */
export function loadDotEnv(): void {
  const candidate = (process as unknown as { loadEnvFile?: (path?: string) => void }).loadEnvFile;
  if (typeof candidate !== 'function') return;

  const explicit = process.env.STOCKY_ENV_FILE;
  const paths = explicit ? [explicit] : ['.env', '.env.local'];
  for (const path of paths) {
    try {
      candidate.call(process, path);
    } catch {
      // file absent; environment variables remain the source of truth
    }
  }
}

/**
 * Strip connection URLs and credentials from anything we might log. Cubre las
 * formas que dejan un error de driver, una cabecera o un SDK:
 * `postgresql://…`, `password=…`, `token: "…"`, `Bearer …`.
 */
export function redactSecrets(text: string): string {
  return text
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, 'postgresql://[REDACTED]')
    // Bearer primero: si el par clave/valor se procesara antes, se llevaría
    // solo la palabra "Bearer" y dejaría el token visible.
    .replace(/bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(
      /(password|pwd|token|secret|authorization|api[_-]?key|admin[_-]?pin)\s*[=:]\s*("[^"]*"|'[^']*'|[^\s;&"',}]+)/gi,
      '$1=[REDACTED]',
    );
}
