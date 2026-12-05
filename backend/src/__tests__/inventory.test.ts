import { describe, expect, it } from 'vitest';
import { FakeInventoryRepository } from '../repos/fake';
import type { SkuRecord } from '../repos/types';

function sku(overrides: Partial<SkuRecord> = {}): SkuRecord {
  return {
    id: 's1',
    producto_id: 'p1',
    estado_catalogo: 'ACTIVO',
    unidad_id: 'u1',
    precio: 10,
    costo_referencia: 5,
    ...overrides,
  };
}

function movement(clientId: string, tipo: 'entrada' | 'venta', cantidad = 1) {
  return {
    sku_id: 's1',
    tipo,
    cantidad,
    client_movimiento_id: clientId,
  } as const;
}

describe('stock ledger', () => {
  it('derives stock from movements and rejects negatives', async () => {
    const repo = new FakeInventoryRepository();
    repo.seedSku(sku());

    const entry = await repo.registerMovement(movement('m1', 'entrada', 1));
    expect(entry.stock).toBe(1);

    const sale = await repo.registerMovement(movement('m2', 'venta', 1));
    expect(sale.stock).toBe(0);

    await expect(repo.registerMovement(movement('m3', 'venta', 1))).rejects.toMatchObject({
      code: 'STOCK_INSUFICIENTE',
      status: 409,
    });
  });

  it('is idempotent by client_movimiento_id', async () => {
    const repo = new FakeInventoryRepository();
    repo.seedSku(sku());

    const first = await repo.registerMovement(movement('same', 'entrada', 2));
    const replay = await repo.registerMovement(movement('same', 'entrada', 2));
    expect(replay.movement.id).toBe(first.movement.id);
    expect(await repo.stockOf('s1')).toBe(2);
  });

  it('rejects movements on a BORRADOR SKU', async () => {
    const repo = new FakeInventoryRepository();
    repo.seedSku(sku({ estado_catalogo: 'BORRADOR' }));

    await expect(repo.registerMovement(movement('m1', 'entrada', 1))).rejects.toMatchObject({
      code: 'SKU_NO_ACTIVO',
      status: 409,
    });
    expect(await repo.stockOf('s1')).toBe(0);
  });
});
