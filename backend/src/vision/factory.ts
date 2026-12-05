import type { AppConfig } from '../config';
import { FakeVisionClient } from './fake';
import { HttpVisionClient } from './http';
import type { VisionClient } from './types';

export function createVisionClient(config: AppConfig): VisionClient {
  if (config.visionMode === 'live' && config.visionUrl) {
    return new HttpVisionClient(config.visionUrl, config.visionTimeoutMs);
  }
  return new FakeVisionClient();
}
