import { describe, expect, it } from 'vitest';
import { labToVectorText, medoidColor } from '../catalog/medoid';

describe('medoidColor', () => {
  it('returns the reference closest to all the others', () => {
    expect(medoidColor([[50, 0, 0], [50, 0, 0], [95, 0, 0]])).toEqual([50, 0, 0]);
  });

  it('returns null without measured colors and copies a single one', () => {
    expect(medoidColor([])).toBeNull();
    expect(medoidColor([[12, 3, 4]])).toEqual([12, 3, 4]);
  });

  it('formats vector(3) with fixed precision for raw SQL', () => {
    expect(labToVectorText([50, -1.5, 2])).toBe('[50.000000,-1.500000,2.000000]');
    expect(labToVectorText(null)).toBeNull();
  });
});
