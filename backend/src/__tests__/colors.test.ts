import { describe, expect, it } from 'vitest';
import { deltaE2000, hexToLab, l2Norm, l2Normalize } from '@stocky/shared';

describe('color math (CIELAB / CIEDE2000)', () => {
  it('is zero for identical colors', () => {
    expect(deltaE2000([50, 2.6772, -79.7751], [50, 2.6772, -79.7751])).toBeCloseTo(0, 6);
  });

  it('matches the CIEDE2000 reference pair', () => {
    // Classic Sharma test pair: expected deltaE ~= 2.0425.
    expect(deltaE2000([50, 2.6772, -79.7751], [50, 0, -82.7485])).toBeCloseTo(2.0425, 3);
  });

  it('maps white to L ~= 100', () => {
    const [L] = hexToLab('#FFFFFF');
    expect(L ?? 0).toBeCloseTo(100, 1);
  });

  it('normalizes an embedding to unit L2 norm', () => {
    const normalized = l2Normalize([3, 4]);
    expect(l2Norm(normalized)).toBeCloseTo(1, 12);
    expect(normalized[0] ?? 0).toBeCloseTo(0.6, 12);
    expect(normalized[1] ?? 0).toBeCloseTo(0.8, 12);
  });
});
