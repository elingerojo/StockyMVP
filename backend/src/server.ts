import { loadDotEnv } from './env-load';
import { loadConfig } from './config';
import { buildDeps } from './build';
import { createApp } from './app';
import { installRedactingConsole, logJson } from './observability/logger';
import { createSentry } from './observability/sentry';

loadDotEnv();
// F9: cualquier log de terceros pasa por la misma redacción.
installRedactingConsole();

const config = loadConfig();
const built = buildDeps(config);
built.deps.sentry = createSentry(config);
// F6: la Bandeja depende de `puede_lote`; el nivel persistente manda sobre el
// default en memoria. La escritura del nivel llega con F8.
await built.deps.experience.cargarNivel(built.deps.db);
const app = createApp(built.deps);

const server = app.listen(config.port, () => {
  logJson('info', 'api_listo', {
    port: config.port,
    db: config.databaseUrl ? 'postgres' : 'fake',
    sentry: built.deps.sentry?.enabled ? 'on' : 'off',
  });
});

process.on('unhandledRejection', (reason) => {
  built.deps.sentry?.captureException(reason, {
    route: 'process/unhandledRejection',
    extra: { reason },
  });
  logJson('error', 'unhandled_rejection', { reason });
});

async function shutdown(): Promise<void> {
  server.close();
  await built.close();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

export { app, server };
