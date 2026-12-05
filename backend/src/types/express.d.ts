import type { Sesion } from '../auth/types';

declare global {
  namespace Express {
    interface Request {
      request_id: string;
      sesion?: Sesion;
    }
  }
}

export {};
