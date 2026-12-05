/**
 * Decision thresholds. They are code, not environment variables (I11). Changing
 * any value requires bumping `version`; the regression test fails otherwise.
 */
export interface DecisionParameters {
  version: number;
  wForma: number;
  wColor: number;
  deltaEMax: number;
  deltaEVeto: number;
  topK: number;
  sMin: number;
  sE0: number;
  gapE0: number;
  stdEmpate: number;
  rangeEmpate: number;
  sGris: number;
  topVecinosPorNivel: number;
}

export const DECISION_PARAMETERS: DecisionParameters = Object.freeze({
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
  topVecinosPorNivel: 5,
});
