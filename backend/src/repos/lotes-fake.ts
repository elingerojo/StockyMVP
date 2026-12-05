import { randomUUID } from 'node:crypto';
import { loteItemReintenta, type LoteEstado } from '@stocky/shared';
import type {
  CancelarLoteResult,
  CreateLoteInput,
  CreateLoteResult,
  LoteEvents,
  LoteItemRecord,
  LoteJob,
  LoteRecord,
  LoteRepository,
  ReintentoLoteResult,
} from './types';
import { MemoryLoteEvents } from './lotes-events';

function estadoDeCierre(procesados: number, exitosos: number, fallidos: number, total: number): LoteEstado {
  if (procesados < total) return 'PROCESANDO';
  if (fallidos === total) return 'FALLIDO';
  return fallidos === 0 ? 'COMPLETADO' : 'PARCIAL';
}

/**
 * Cola de servidor en memoria (F6.5), misma maquina de estados que la version
 * Pg. Se usa en `verify:fast`, donde no hay Postgres: el worker de pruebas
 * reclama con `claimNext` y el procesador real aplica los mismos efectos.
 */
export class MemoryLoteRepository implements LoteRepository {
  private readonly lotes = new Map<string, LoteRecord>();
  private readonly itemStore = new Map<string, LoteItemRecord>();
  private readonly byClient = new Map<string, string>();

  constructor(private readonly events: LoteEvents = new MemoryLoteEvents()) {}

  private publish(lote: LoteRecord): void {
    void this.events.publish({
      lote_id: lote.id,
      estado: lote.estado,
      total: lote.total,
      procesados: lote.procesados,
      exitosos: lote.exitosos,
      fallidos: lote.fallidos,
      actualizado_en: lote.actualizado_en.toISOString(),
    });
  }

  private recalcular(loteId: string): LoteRecord | null {
    const lote = this.lotes.get(loteId);
    if (!lote) return null;
    const propios = [...this.itemStore.values()].filter((item) => item.lote_id === loteId);
    const procesados = propios.filter(
      (item) => item.estado === 'OK' || item.estado === 'ERROR' || item.estado === 'OMITIDO',
    ).length;
    const exitosos = propios.filter((item) => item.estado === 'OK').length;
    const fallidos = propios.filter((item) => item.estado === 'ERROR').length;

    lote.procesados = procesados;
    lote.exitosos = exitosos;
    lote.fallidos = fallidos;
    if (lote.estado !== 'CANCELADO') {
      lote.estado = estadoDeCierre(procesados, exitosos, fallidos, lote.total);
    }
    lote.actualizado_en = new Date();
    this.lotes.set(lote.id, lote);
    return lote;
  }

  async create(input: CreateLoteInput): Promise<CreateLoteResult> {
    const existenteId = this.byClient.get(input.clientLoteId);
    if (existenteId) {
      const existente = this.lotes.get(existenteId);
      if (existente) return { lote: existente, created: false };
    }
    const ahora = new Date();
    const lote: LoteRecord = {
      id: randomUUID(),
      client_lote_id: input.clientLoteId,
      tipo: input.tipo,
      estado: 'PENDIENTE',
      total: input.items.length,
      procesados: 0,
      exitosos: 0,
      fallidos: 0,
      credencial: input.credencial,
      lote_origen_id: input.loteOrigenId,
      confirmado_en: input.confirmadoEn,
      creado_en: ahora,
      actualizado_en: ahora,
    };
    this.lotes.set(lote.id, lote);
    this.byClient.set(input.clientLoteId, lote.id);
    for (const item of input.items) {
      const record: LoteItemRecord = {
        id: randomUUID(),
        lote_id: lote.id,
        client_item_id: item.client_item_id,
        estado: 'PENDIENTE',
        payload: item.payload,
        operacion:
          typeof item.payload.operacion === 'string'
            ? (item.payload.operacion as LoteItemRecord['operacion'])
            : null,
        resultado: null,
        error_code: null,
        intentos: 0,
        proximo_intento_en: ahora,
        creado_en: ahora,
        actualizado_en: ahora,
      };
      this.itemStore.set(record.id, record);
    }
    this.publish(lote);
    return { lote, created: true };
  }

  async findByClientId(clientLoteId: string): Promise<LoteRecord | null> {
    const id = this.byClient.get(clientLoteId);
    return id ? this.lotes.get(id) ?? null : null;
  }

  async get(id: string): Promise<LoteRecord | null> {
    return this.lotes.get(id) ?? null;
  }

  async list(limit: number): Promise<LoteRecord[]> {
    return [...this.lotes.values()]
      .sort((a, b) => b.creado_en.getTime() - a.creado_en.getTime())
      .slice(0, limit);
  }

  async items(loteId: string): Promise<LoteItemRecord[]> {
    return [...this.itemStore.values()]
      .filter((item) => item.lote_id === loteId)
      .sort((a, b) => a.creado_en.getTime() - b.creado_en.getTime());
  }

  async getItem(id: string): Promise<LoteItemRecord | null> {
    return this.itemStore.get(id) ?? null;
  }

  async claimNext(_leaseSegundos: number): Promise<LoteJob | null> {
    const ahora = Date.now();
    const candidato = [...this.itemStore.values()]
      .filter((item) => {
        if (item.estado !== 'PENDIENTE') return false;
        if (item.proximo_intento_en.getTime() > ahora) return false;
        const lote = this.lotes.get(item.lote_id);
        return Boolean(
          lote &&
            lote.estado !== 'CANCELADO' &&
            lote.estado !== 'COMPLETADO' &&
            lote.estado !== 'FALLIDO',
        );
      })
      .sort((a, b) => a.creado_en.getTime() - b.creado_en.getTime())[0];
    if (!candidato) return null;

    candidato.estado = 'PROCESANDO';
    candidato.intentos += 1;
    candidato.actualizado_en = new Date();
    this.itemStore.set(candidato.id, candidato);

    const lote = this.lotes.get(candidato.lote_id);
    if (!lote) return null;
    if (lote.estado === 'PENDIENTE') {
      lote.estado = 'PROCESANDO';
      lote.actualizado_en = new Date();
      this.lotes.set(lote.id, lote);
      this.publish(lote);
    }
    return { lote, item: candidato };
  }

  async completeItem(itemId: string, resultado: unknown): Promise<LoteRecord | null> {
    const item = this.itemStore.get(itemId);
    if (!item) return null;
    item.estado = 'OK';
    item.resultado = resultado;
    item.error_code = null;
    item.actualizado_en = new Date();
    this.itemStore.set(item.id, item);
    const lote = this.recalcular(item.lote_id);
    if (lote) this.publish(lote);
    return lote;
  }

  async failItem(
    itemId: string,
    errorCode: string,
    maxIntentos: number,
  ): Promise<LoteRecord | null> {
    const item = this.itemStore.get(itemId);
    if (!item) return null;
    item.error_code = errorCode;
    item.actualizado_en = new Date();
    if (loteItemReintenta(errorCode) && item.intentos < maxIntentos) {
      item.estado = 'PENDIENTE';
      item.proximo_intento_en = new Date(Date.now() + Math.min(60_000, 1_000 * 2 ** item.intentos));
    } else {
      item.estado = 'ERROR';
    }
    this.itemStore.set(item.id, item);
    const lote = this.recalcular(item.lote_id);
    if (lote) this.publish(lote);
    return lote;
  }

  async omitirItem(itemId: string, resultado?: unknown): Promise<LoteRecord | null> {
    const item = this.itemStore.get(itemId);
    if (!item) return null;
    item.estado = 'OMITIDO';
    item.error_code = null;
    if (resultado !== undefined) item.resultado = resultado;
    item.actualizado_en = new Date();
    this.itemStore.set(item.id, item);
    const lote = this.recalcular(item.lote_id);
    if (lote) this.publish(lote);
    return lote;
  }

  async releaseExpiredLeases(leaseSegundos: number): Promise<number> {
    const limite = Date.now() - leaseSegundos * 1000;
    let liberados = 0;
    for (const item of this.itemStore.values()) {
      if (item.estado !== 'PROCESANDO' || item.actualizado_en.getTime() > limite) continue;
      item.estado = 'PENDIENTE';
      item.intentos += 1;
      item.proximo_intento_en = new Date();
      item.actualizado_en = new Date();
      liberados += 1;
      const lote = this.recalcular(item.lote_id);
      if (lote) this.publish(lote);
    }
    return liberados;
  }

  async reintentar(
    loteId: string,
    reintentables: readonly string[],
  ): Promise<ReintentoLoteResult | null> {
    const lote = this.lotes.get(loteId);
    if (!lote) return null;
    let reintentados = 0;
    for (const item of this.itemStore.values()) {
      if (item.lote_id !== loteId || item.estado !== 'ERROR') continue;
      if (!item.error_code || !reintentables.includes(item.error_code)) continue;
      item.estado = 'PENDIENTE';
      item.intentos = 0;
      item.error_code = null;
      item.proximo_intento_en = new Date();
      item.actualizado_en = new Date();
      reintentados += 1;
    }
    if (reintentados > 0 && lote.estado !== 'CANCELADO') {
      lote.estado = 'PROCESANDO';
      lote.actualizado_en = new Date();
    }
    const actualizado = this.recalcular(loteId) ?? lote;
    if (actualizado.estado !== 'COMPLETADO' && reintentados > 0) actualizado.estado = 'PROCESANDO';
    this.publish(actualizado);
    return { lote: actualizado, reintentados };
  }

  async cancelar(loteId: string): Promise<CancelarLoteResult | null> {
    const lote = this.lotes.get(loteId);
    if (!lote) return null;
    let omitidos = 0;
    for (const item of this.itemStore.values()) {
      if (item.lote_id !== loteId) continue;
      if (item.estado !== 'PENDIENTE' && item.estado !== 'PROCESANDO') continue;
      item.estado = 'OMITIDO';
      item.error_code = null;
      item.actualizado_en = new Date();
      omitidos += 1;
    }
    const actualizado = this.recalcular(loteId) ?? lote;
    actualizado.estado = 'CANCELADO';
    actualizado.actualizado_en = new Date();
    this.publish(actualizado);
    return { lote: actualizado, omitidos };
  }
}
