import type { AppDeps } from '../deps';
import { codigoDeFallo, procesarItemLote } from './processor';

export interface LoteRunnerOptions {
  concurrency: number;
  leaseSegundos: number;
  maxIntentos: number;
  pollMs: number;
}

const LEASE_BARRIDO_MS = 30_000;

/**
 * Consumidor de `lotes` (F6.5). Cada item corre en su propia transaccion; el
 * lock es `SKIP LOCKED` en Pg. El mismo runner sirve al proceso `worker` real
 * y a las pruebas de `verify:fast` con la cola en memoria.
 */
export class LoteRunner {
  private parado = false;

  constructor(
    private readonly deps: AppDeps,
    private readonly options: LoteRunnerOptions,
  ) {}

  detener(): void {
    this.parado = true;
  }

  /**
   * Ejecuta un item si hay uno vencido. Devuelve `true` cuando trabajo, de modo
   * que el bucle sabe si debe volver a intentar sin dormir.
   */
  async paso(): Promise<boolean> {
    const job = await this.deps.lotes.claimNext(this.options.leaseSegundos);
    if (!job) return false;

    const requestId = `lote-item-${job.item.id}`;
    try {
      const outcome = await procesarItemLote(this.deps, job.lote, job.item, requestId);
      if (outcome.estado === 'OK') {
        await this.deps.lotes.completeItem(job.item.id, outcome.resultado);
      } else {
        await this.deps.lotes.omitirItem(job.item.id, outcome.resultado);
      }
    } catch (error) {
      const code = codigoDeFallo(error);
      console.error(`[${requestId}] lote: ${(error as Error).message}`);
      await this.deps.lotes.failItem(job.item.id, code, this.options.maxIntentos);
    }
    return true;
  }

  /** Drena la cola disponible; se usa en pruebas y en el barrido manual. */
  async procesarPendientes(maxPasos = 200): Promise<number> {
    let procesados = 0;
    while (procesados < maxPasos && (await this.paso())) {
      procesados += 1;
    }
    return procesados;
  }

  /** Bucle del proceso `worker`: N consumidores y barrido de leases vencidos. */
  async iniciar(): Promise<void> {
    const consumidores = Math.max(1, Math.min(2, this.options.concurrency));
    const barrido = setInterval(() => {
      void this.deps.lotes
        .releaseExpiredLeases(this.options.leaseSegundos)
        .catch((error: unknown) =>
          console.error(`worker: lease ${(error as Error).message}`),
        );
    }, LEASE_BARRIDO_MS);
    barrido.unref?.();

    try {
      await Promise.all(
        Array.from({ length: consumidores }, () => this.consumir()),
      );
    } finally {
      clearInterval(barrido);
    }
  }

  private async consumir(): Promise<void> {
    while (!this.parado) {
      const trabajo = await this.paso().catch((error: unknown) => {
        console.error(`worker: ${(error as Error).message}`);
        return false;
      });
      if (!trabajo) {
        await new Promise((resolve) => setTimeout(resolve, this.options.pollMs));
      }
    }
  }
}
