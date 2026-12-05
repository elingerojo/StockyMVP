import type { Pool } from 'pg';
import type { AppConfig } from './config';
import type { AppDeps } from './deps';
import { createPool } from './db';
import { MemorySessionStore } from './auth/store-memory';
import { PgSessionStore } from './auth/store-pg';
import { ExperienceService } from './experience';
import {
  FakeCandidateRepository,
  FakeInventoryRepository,
  MemoryCaptureRepository,
} from './repos/fake';
import {
  MemoryAutoguardadoRepository,
  PgAutoguardadoRepository,
} from './repos/autoguardado';
import { FakeCatalogRepository } from './repos/catalog-fake';
import { PgCatalogRepository } from './repos/catalog-pg';
import { PgCandidateRepository, PgCaptureRepository, PgInventoryRepository } from './repos/pg';
import { MemoryLoteEvents, PgLoteEvents } from './repos/lotes-events';
import { MemoryLoteRepository } from './repos/lotes-fake';
import { PgLoteRepository } from './repos/lotes-pg';
import { createObjectStorage } from './storage';
import { createVisionClient } from './vision/factory';
import { ModelPairGuard } from './vision/pair';

export interface BuiltApp {
  deps: AppDeps;
  close(): Promise<void>;
}

/**
 * Thin local (no DATABASE_URL) wires in-memory fakes; anything with a
 * DATABASE_URL uses raw Postgres repositories. Vision follows VISION_MODE.
 */
export function buildDeps(config: AppConfig): BuiltApp {
  const vision = createVisionClient(config);
  const storage = createObjectStorage(config);

  if (config.databaseUrl) {
    const pool: Pool = createPool(config.databaseUrl);
    const loteEvents = new PgLoteEvents(pool);
    return {
      deps: {
        config,
        db: pool,
        candidateRepo: new PgCandidateRepository(pool),
        captureRepo: new PgCaptureRepository(pool),
        inventoryRepo: new PgInventoryRepository(pool),
        catalogRepo: new PgCatalogRepository(pool),
        storage,
        sessionStore: new PgSessionStore(pool),
        vision,
        modelPair: new ModelPairGuard({ config, db: pool, vision }),
        experience: new ExperienceService('principiante', pool),
        autoguardado: new PgAutoguardadoRepository(pool),
        lotes: new PgLoteRepository(pool),
        loteEvents,
      },
      close: async () => {
        await loteEvents.close();
        await pool.end();
      },
    };
  }

  const fakeCatalog = new FakeCatalogRepository();
  const loteEvents = new MemoryLoteEvents();
  return {
    deps: {
      config,
      db: null,
      candidateRepo: new FakeCandidateRepository(),
      captureRepo: new MemoryCaptureRepository(),
      inventoryRepo: new FakeInventoryRepository(async (id) => fakeCatalog.getSkuDetail(id)),
      catalogRepo: fakeCatalog,
      storage,
      sessionStore: new MemorySessionStore(),
      vision,
      modelPair: new ModelPairGuard({ config, db: null, vision }),
      experience: new ExperienceService(),
      autoguardado: new MemoryAutoguardadoRepository(),
      lotes: new MemoryLoteRepository(loteEvents),
      loteEvents,
    },
    close: async () => {
      await loteEvents.close();
    },
  };
}
