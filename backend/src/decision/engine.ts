import {
  deltaE2000,
  type Candidato,
  type CandidatoNivel,
  type Decision,
  type Metricas,
  type Motivo,
  type Salida,
} from '@stocky/shared';
import type { Neighbor, NeighborSet } from '../repos/types';
import { DECISION_PARAMETERS, type DecisionParameters } from './parameters';

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export interface ScoredCandidate {
  nivel: CandidatoNivel;
  id: string;
  productoId: string | null;
  /** Combined shape + color score, used for ranking, metrics and display. */
  score: number;
  /** Cosine shape similarity, used for the per-level thresholds. */
  shapeSim: number;
  deltaE: number | null;
  codigo: string | null;
  nombre: string | null;
}

export interface DecisionInput {
  embedding: number[];
  colorLab: number[] | null;
  neighbors: NeighborSet;
  params?: DecisionParameters;
}

export interface DecisionOutput {
  decision: Decision;
  motivo: Motivo;
  salida: Salida;
  metricas: Metricas;
  candidatos: Candidato[];
  scores: ScoredCandidate[];
}

function asLab(values: number[]): [number, number, number] {
  return [values[0] ?? 0, values[1] ?? 0, values[2] ?? 0];
}

function evaluateNeighbor(
  neighbor: Neighbor,
  queryLab: number[] | null,
  params: DecisionParameters,
): ScoredCandidate {
  const refColor = neighbor.skuColorLab ?? neighbor.colorLab;
  let deltaE: number | null = null;
  let colorScore = 0;

  if (queryLab && queryLab.length === 3 && refColor && refColor.length === 3) {
    deltaE = deltaE2000(asLab(queryLab), asLab(refColor));
    colorScore = clamp01(1 - deltaE / params.deltaEMax);
  }

  const shapeSim = clamp01(neighbor.shapeSim);
  const score =
    neighbor.nivel === 'CATEGORIA'
      ? shapeSim
      : params.wForma * shapeSim + params.wColor * colorScore;

  return {
    nivel: neighbor.nivel,
    id: neighbor.ownerId,
    productoId: neighbor.productoId,
    score,
    shapeSim,
    deltaE,
    codigo: neighbor.codigo ?? null,
    nombre: neighbor.nombre ?? null,
  };
}

function bestPerOwner(list: ScoredCandidate[]): ScoredCandidate[] {
  const map = new Map<string, ScoredCandidate>();
  for (const candidate of list) {
    const key = `${candidate.nivel}:${candidate.id}`;
    const previous = map.get(key);
    if (!previous || candidate.score > previous.score) {
      map.set(key, candidate);
    }
  }
  return [...map.values()].sort((a, b) => b.score - a.score);
}

function computeMetrics(sorted: ScoredCandidate[], params: DecisionParameters): Metricas {
  const scores = sorted.map((candidate) => candidate.score);
  const s1 = scores[0] ?? 0;
  const s2 = scores[1] ?? 0;
  const last = scores[scores.length - 1] ?? 0;
  const gap = s1 - s2;
  const range = scores.length > 0 ? s1 - last : 0;
  const mean =
    scores.length > 0 ? scores.reduce((acc, value) => acc + value, 0) / scores.length : 0;
  const variance =
    scores.length > 0
      ? scores.reduce((acc, value) => acc + (value - mean) * (value - mean), 0) / scores.length
      : 0;
  return {
    s1,
    gap,
    std: Math.sqrt(variance),
    range,
    parametros_version: params.version,
  };
}

interface Verdict {
  decision: Decision;
  motivo: Motivo;
  salida: Salida;
}

function chooseVerdict(
  neighbors: NeighborSet,
  sku: ScoredCandidate[],
  producto: ScoredCandidate[],
  categoria: ScoredCandidate[],
  metricas: Metricas,
  params: DecisionParameters,
): Verdict {
  // 1. Cold start: no active references at all.
  if (neighbors.totalActivas === 0) {
    return { decision: 'ALTA_MANUAL', motivo: 'cold_start', salida: 'ALTA_MANUAL' };
  }

  const bestShape = Math.max(
    sku[0]?.shapeSim ?? 0,
    producto[0]?.shapeSim ?? 0,
    categoria[0]?.shapeSim ?? 0,
  );

  // 2. No neighbour reaches sMin.
  if (bestShape < params.sMin) {
    return { decision: 'ALTA_MANUAL', motivo: 'sin_evidencia', salida: 'ALTA_MANUAL' };
  }

  const bestSku = sku[0];
  const bestProducto = producto[0];
  const bestCategoria = categoria[0];

  // 3. Exact variant: strong shape, color inside tolerance, clear gap.
  if (
    bestSku &&
    bestSku.shapeSim >= params.sE0 &&
    bestSku.deltaE !== null &&
    bestSku.deltaE <= params.deltaEVeto &&
    metricas.gap >= params.gapE0
  ) {
    return { decision: 'PRODUCTOS', motivo: 'coincidencia_variante', salida: 'E0_V' };
  }

  // 4. Color veto: strong shape but the measured color is incompatible.
  if (bestSku && bestSku.shapeSim >= params.sE0 && bestSku.deltaE !== null && bestSku.deltaE > params.deltaEVeto) {
    return { decision: 'PRODUCTOS', motivo: 'color_incompatible', salida: 'E0_M' };
  }

  // 5. Two variants of the same parent that do not separate: model is safe.
  if (
    bestSku &&
    bestSku.shapeSim >= params.sE0 &&
    (bestSku.deltaE === null || bestSku.deltaE <= params.deltaEVeto)
  ) {
    const sibling = sku.find(
      (candidate) =>
        candidate !== bestSku &&
        candidate.productoId !== null &&
        candidate.productoId === bestSku.productoId &&
        candidate.shapeSim >= params.sE0 &&
        bestSku.score - candidate.score < params.gapE0,
    );
    if (sibling) {
      return { decision: 'PRODUCTOS', motivo: 'coincidencia_modelo', salida: 'E0_M' };
    }
  }

  // 6. Model identified with a clear gap over any other product.
  if (bestProducto && bestProducto.shapeSim >= params.sGris && metricas.gap >= params.gapE0) {
    return { decision: 'PRODUCTOS', motivo: 'coincidencia_modelo', salida: 'E0_M' };
  }

  // 7. Visual tie: dispersion above the tie tolerance.
  if (metricas.std > params.stdEmpate || metricas.range > params.rangeEmpate) {
    return { decision: 'CATEGORIAS', motivo: 'empate_visual', salida: 'CATEGORIAS' };
  }

  // 8. Product in the grey band.
  if (
    bestProducto &&
    bestProducto.shapeSim >= params.sMin &&
    bestProducto.shapeSim < params.sGris
  ) {
    return { decision: 'PRODUCTOS', motivo: 'zona_gris', salida: 'E1' };
  }

  // 9. Only weak SKU/product neighbours.
  if (bestSku || bestProducto) {
    return { decision: 'PRODUCTOS', motivo: 'candidatos_debiles', salida: 'E1' };
  }

  // 10. Only category-level references.
  if (bestCategoria) {
    return { decision: 'ALTA_MANUAL', motivo: 'nivel_categoria', salida: 'ALTA_MANUAL' };
  }

  return { decision: 'PRODUCTOS', motivo: 'candidatos_debiles', salida: 'E1' };
}

function toCandidatos(sorted: ScoredCandidate[], topK: number): Candidato[] {
  return sorted.slice(0, topK).map((candidate) => {
    const item: Candidato = {
      nivel: candidate.nivel,
      id: candidate.id,
      score: round4(candidate.score),
    };
    if (candidate.nivel !== 'CATEGORIA') {
      item.producto_id = candidate.productoId;
    }
    if (candidate.deltaE !== null) {
      item.delta_e = round4(candidate.deltaE);
    }
    if (candidate.codigo) item.codigo = candidate.codigo;
    if (candidate.nombre) item.nombre = candidate.nombre;
    return item;
  });
}

/**
 * The cascade of 00 §1.2, evaluated in order; the first trigger wins.
 * Levels use their own thresholds: SKU sE0/gapE0, PRODUCTO sGris, CATEGORIA sMin.
 */
export function decide(input: DecisionInput): DecisionOutput {
  const params = input.params ?? DECISION_PARAMETERS;
  const queryLab = input.colorLab && input.colorLab.length === 3 ? input.colorLab : null;

  const sku = bestPerOwner(input.neighbors.sku.map((n) => evaluateNeighbor(n, queryLab, params)));
  const producto = bestPerOwner(
    input.neighbors.producto.map((n) => evaluateNeighbor(n, queryLab, params)),
  );
  const categoria = bestPerOwner(
    input.neighbors.categoria.map((n) => evaluateNeighbor(n, queryLab, params)),
  );

  const all = [...sku, ...producto, ...categoria].sort((a, b) => b.score - a.score);
  const metricas = computeMetrics(all, params);
  const verdict = chooseVerdict(input.neighbors, sku, producto, categoria, metricas, params);

  return {
    ...verdict,
    metricas,
    candidatos: toCandidatos(all, params.topK),
    scores: all.slice(0, params.topK),
  };
}
