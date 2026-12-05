import { loadDotEnv } from './env-load';
import { loadConfig } from './config';
import { buildDeps } from './build';
import { createApp } from './app';

loadDotEnv();

const config = loadConfig();
const built = buildDeps(config);
const app = createApp(built.deps);

const server = app.listen(config.port, () => {
  console.log(`api listening on :${config.port} (${config.databaseUrl ? 'postgres' : 'fake'} mode)`);
});

async function shutdown(): Promise<void> {
  server.close();
  await built.close();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());

export { app, server };
