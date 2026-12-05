import { deltaE2000, type LAB } from '@stocky/shared';

function toLab(values: readonly number[] | null | undefined): LAB | null {
  if (!values || values.length !== 3) return null;
  const [L, a, b] = values;
  if (L === undefined || a === undefined || b === undefined) return null;
  if (![L, a, b].every((value) => Number.isFinite(value))) return null;
  return [L, a, b];
}

/**
 * I31 / D26: `skus.color_lab` es el medoid de las referencias activas del SKU.
 * La referencia elegida es la que minimiza la suma de CIEDE2000 contra las
 * demás; no se promedia, porque el medoid es un color que existe.
 */
export function medoidColor(labs: ReadonlyArray<readonly number[]>): number[] | null {
  const valid = labs.map(toLab).filter((lab): lab is LAB => lab !== null);
  if (valid.length === 0) return null;
  if (valid.length === 1) return [...(valid[0] as LAB)];

  let best: LAB = valid[0] as LAB;
  let bestCost = Number.POSITIVE_INFINITY;
  for (const candidate of valid) {
    let cost = 0;
    for (const other of valid) {
      cost += deltaE2000(candidate, other);
    }
    if (cost < bestCost) {
      bestCost = cost;
      best = candidate;
    }
  }
  return [...best];
}

/** Formato estable para `vector(3)` en SQL crudo. */
export function labToVectorText(lab: readonly number[] | null): string | null {
  if (!lab || lab.length !== 3) return null;
  return `[${lab.map((value) => Number(value).toFixed(6)).join(',')}]`;
}
