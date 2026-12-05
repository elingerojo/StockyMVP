import type { Pool } from 'pg';
import type { AppConfig } from './config';
import type { SentryReporter } from './observability/sentry';
import type { SessionStore } from './auth/types';
import type { ExperienceService } from './experience';
import type { AutoguardadoRepository } from './repos/autoguardado';
import type {
  CandidateRepository,
  CaptureRepository,
  CatalogRepository,
  InventoryRepository,
  LoteEvents,
  LoteRepository,
} from './repos/types';
import type { ObjectStorage } from './storage/types';
import type { VisionClient } from './vision/types';
import type { ModelPairGuard } from './vision/pair';

export interface AppDeps {
  config: AppConfig;
  db: Pool | null;
  candidateRepo: CandidateRepository;
  captureRepo: CaptureRepository;
  inventoryRepo: InventoryRepository;
  /** F4: alta, fotos y catálogos operativos. */
  catalogRepo: CatalogRepository;
  /** F4: un solo cuaderno de imágenes, `tmp/` o `catalogo/`. */
  storage: ObjectStorage;
  sessionStore: SessionStore;
  vision: VisionClient;
  /** F3: compara el par declarado por vision con la fila activa. */
  modelPair: ModelPairGuard;
  experience: ExperienceService;
  /** F8: formulario de alta guardado, compartido entre la app y `/admin`. */
  autoguardado: AutoguardadoRepository;
  /** F6.5: cola de servidor y fan-out de progreso para SSE. */
  lotes: LoteRepository;
  loteEvents: LoteEvents;
  /** F9: reporter opcional; sin DSN el app crea uno apagado. */
  sentry?: SentryReporter;
}
