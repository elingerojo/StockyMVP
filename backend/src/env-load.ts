/**
 * Optionally load a local `.env` without adding a dependency. Never loads
 * production secrets locally: the file simply does not exist in this workspace.
 */
export function loadDotEnv(): void {
  const candidate = (process as unknown as { loadEnvFile?: (path?: string) => void }).loadEnvFile;
  if (typeof candidate === 'function') {
    try {
      candidate.call(process);
    } catch {
      // no .env file present; environment variables remain the source of truth
    }
  }
}
