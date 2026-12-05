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

/** Strip connection URLs and passwords from anything we might log. */
export function redactSecrets(text: string): string {
  return text
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, 'postgresql://[REDACTED]')
    .replace(/(password|pwd)=([^\s;&"']+)/gi, '$1=[REDACTED]');
}
