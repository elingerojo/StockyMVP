import { loadDotEnv } from '../env-load';

/**
 * verify:smoke — production, read-only. Only health and reads; it never writes,
 * migrates, creates altas, registers movements or purges.
 */
async function main(): Promise<void> {
  loadDotEnv();
  const origin = process.env.API_ORIGIN;
  if (!origin) {
    console.error('verify:smoke: falta API_ORIGIN; se aborta.');
    process.exitCode = 1;
    return;
  }
  const response = await fetch(`${origin}/health`);
  if (!response.ok) {
    console.error(`verify:smoke: /health respondio ${response.status}`);
    process.exitCode = 1;
    return;
  }
  console.log('verify:smoke: salud ok (solo lectura).');
}

main().catch((error: unknown) => {
  console.error('verify:smoke: error', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
