import type { Pool } from 'pg';
import type { AppConfig } from './config';
import type { SessionStore } from './auth/types';
import type { ExperienceService } from './experience';
import type {
  CandidateRepository,
  CaptureRepository,
  InventoryRepository,
} from './repos/types';
import type { VisionClient } from './vision/types';
import type { ModelPairGuard } from './vision/pair';

export interface AppDeps {
  config: AppConfig;
  db: Pool | null;
  candidateRepo: CandidateRepository;
  captureRepo: CaptureRepository;
  inventoryRepo: InventoryRepository;
  sessionStore: SessionStore;
  vision: VisionClient;
  /** F3: compara el par declarado por vision con la fila activa. */
  modelPair: ModelPairGuard;
  experience: ExperienceService;
}
