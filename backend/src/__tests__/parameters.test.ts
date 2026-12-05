import { describe, expect, it } from 'vitest';
import { DECISION_PARAMETERS } from '../decision/parameters';

describe('decision parameters (regression)', () => {
  it('keeps the inherited values with version 4', () => {
    expect(DECISION_PARAMETERS).toMatchObject({
      version: 4,
      wForma: 0.75,
      wColor: 0.25,
      deltaEMax: 20,
      deltaEVeto: 12,
      topK: 12,
      sMin: 0.6,
      sE0: 0.9,
      gapE0: 0.1,
      stdEmpate: 0.02,
      rangeEmpate: 0.05,
      sGris: 0.7,
    });
  });
});
