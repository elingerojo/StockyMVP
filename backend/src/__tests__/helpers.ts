import request from 'supertest';
import type { Express } from 'express';
import { loadConfig, type AppConfig } from '../config';
import { createApp } from '../app';
import type { AppDeps } from '../deps';
import {
  FakeCandidateRepository,
  FakeInventoryRepository,
  MemoryCaptureRepository,
} from '../repos/fake';
import { FakeCatalogRepository } from '../repos/catalog-fake';
import { MemoryLoteEvents } from '../repos/lotes-events';
import { MemoryLoteRepository } from '../repos/lotes-fake';
import {
  MemoryAutoguardadoRepository,
  type AutoguardadoRepository,
} from '../repos/autoguardado';
import { FakeObjectStorage } from '../storage/fake';
import { MemorySessionStore } from '../auth/store-memory';
import { ExperienceService } from '../experience';
import { FakeVisionClient } from '../vision/fake';
import { ModelPairGuard } from '../vision/pair';
import type { LoteEvents, LoteRepository } from '../repos/types';

export const PHOTO = Buffer.from('stocky-test-photo');

export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  const env: Record<string, string> = {
    NODE_ENV: 'test',
    ADMIN_PIN: 'dev-pin',
    AUTH_MODE: 'fake',
    R2_MODE: 'fake',
    VISION_MODE: 'fake',
    SESSION_COOKIE_NAME: '__Host-sesion',
    SESSION_TTL_DIAS: '1',
    ELEVACION_MIN: '15',
    INVITACION_TTL_HORAS: '72',
    CORS_ORIGIN: 'http://localhost:4200',
    LOTE_MAX_ITEMS: '5',
    // Sin tope efectivo en pruebas: cada test decide si quiere provocar un 429.
    RATE_LIMIT_MAX: '100000',
    RATE_LIMIT_WINDOW_MS: '60000',
    SENTRY_DSN: '',
    ...overrides,
  };
  return loadConfig(env as unknown as NodeJS.ProcessEnv);
}

export interface TestContext {
  app: Express;
  deps: AppDeps;
  candidate: FakeCandidateRepository;
  inventory: FakeInventoryRepository;
  captures: MemoryCaptureRepository;
  catalog: FakeCatalogRepository;
  storage: FakeObjectStorage;
  store: MemorySessionStore;
  experience: ExperienceService;
  autoguardado: AutoguardadoRepository;
  lotes: LoteRepository;
  loteEvents: LoteEvents;
}

export function buildTestApp(overrides: Record<string, string> = {}): TestContext {
  const config = testConfig(overrides);
  const candidate = new FakeCandidateRepository();
  const captures = new MemoryCaptureRepository();
  const catalog = new FakeCatalogRepository();
  const inventory = new FakeInventoryRepository(async (id) => catalog.getSkuDetail(id));
  const storage = new FakeObjectStorage();
  const store = new MemorySessionStore();
  const experience = new ExperienceService('principiante');
  const autoguardado = new MemoryAutoguardadoRepository();
  const vision = new FakeVisionClient();
  const loteEvents = new MemoryLoteEvents();
  const lotes = new MemoryLoteRepository(loteEvents);
  const deps: AppDeps = {
    config,
    db: null,
    candidateRepo: candidate,
    captureRepo: captures,
    inventoryRepo: inventory,
    catalogRepo: catalog,
    storage,
    sessionStore: store,
    vision,
    modelPair: new ModelPairGuard({ config, db: null, vision }),
    experience,
    autoguardado,
    lotes,
    loteEvents,
  };
  const app = createApp(deps);
  return {
    app,
    deps,
    candidate,
    inventory,
    captures,
    catalog,
    storage,
    store,
    experience,
    autoguardado,
    lotes,
    loteEvents,
  };
}

export function cookieFrom(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw)
    ? (raw as string[])
    : typeof raw === 'string'
      ? [raw]
      : [];
  const cookie = list.find((value) => value.startsWith('__Host-sesion='));
  if (!cookie) throw new Error('no session cookie in response');
  return cookie.split(';')[0] ?? '';
}

export async function enrol(
  app: Express,
  store: MemorySessionStore,
  etiqueta = 'test-device',
): Promise<string> {
  const invitacion = await store.createInvitacion(etiqueta, 72);
  const response = await request(app)
    .post('/api/v1/auth/enrolar')
    .send({ token: invitacion.token, etiqueta });
  if (response.status !== 201) {
    throw new Error(`enrol failed ${response.status}: ${JSON.stringify(response.body)}`);
  }
  return cookieFrom(response);
}

export async function elevate(app: Express, cookie: string, pin = 'dev-pin'): Promise<void> {
  const response = await request(app)
    .post('/api/v1/auth/elevar')
    .set('Cookie', cookie)
    .send({ pin });
  if (response.status !== 200) {
    throw new Error(`elevate failed ${response.status}: ${JSON.stringify(response.body)}`);
  }
}
