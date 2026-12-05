import { loadDotEnv, redactSecrets } from '../env-load';
import { loadConfig } from '../config';
import { createPool } from '../db';

/**
 * F3: comparacion de distribuciones, **solo lectura**.
 *
 * Compara `s1`, `gap` y `delta_e` por nivel contra la version anterior de
 * parametros. No escribe en la base, no cambia parametros y no toca capturas:
 * sirve para decidir si el par nuevo corrio las decisiones antes de aprobar el
 * cambio. Uso: `npm run vision:shift`.
 */

const LIMIT = 500;
const NIVELES = ['SKU', 'PRODUCTO', 'CATEGORIA'] as const;
type Nivel = (typeof NIVELES)[number];

interface ScoreRow {
  nivel?: string;
  score?: number;
  delta_e?: number;
}

interface CapturaRow {
  parametros_version: number;
  scores: unknown;
}

interface Group {
  version: number;
  n: number;
  s1: number;
  gap: number;
  delta: Record<Nivel, { sum: number; count: number }>;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function scoresOf(raw: unknown): ScoreRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is ScoreRow => typeof item === 'object' && item !== null);
}

function emptyGroup(version: number): Group {
  return {
    version,
    n: 0,
    s1: 0,
    gap: 0,
    delta: {
      SKU: { sum: 0, count: 0 },
      PRODUCTO: { sum: 0, count: 0 },
      CATEGORIA: { sum: 0, count: 0 },
    },
  };
}

function deltaMean(group: Group, nivel: Nivel): number | null {
  const bucket = group.delta[nivel];
  return bucket.count > 0 ? bucket.sum / bucket.count : null;
}

function format(value: number | null, digits = 4): string {
  return value === null ? 'n/d' : value.toFixed(digits);
}

function shift(before: number | null, after: number | null): string {
  if (before === null || after === null) return 'n/d';
  const diff = after - before;
  const sign = diff >= 0 ? '+' : '';
  const pct = before === 0 ? 'n/d' : `${sign}${((diff / Math.abs(before)) * 100).toFixed(1)}%`;
  return `${sign}${diff.toFixed(4)} (${pct})`;
}

async function main(): Promise<void> {
  loadDotEnv();
  const config = loadConfig();
  if (!config.databaseUrl) {
    console.error('vision:shift: falta DATABASE_URL; es un informe de solo lectura sobre la base.');
    process.exitCode = 1;
    return;
  }

  const pool = createPool(config.databaseUrl);
  try {
    const result = await pool.query<CapturaRow>(
      `SELECT parametros_version, scores
         FROM capturas
        WHERE scores <> '[]'::jsonb
        ORDER BY creado_en DESC
        LIMIT $1`,
      [LIMIT],
    );

    const groups = new Map<number, Group>();
    for (const row of result.rows) {
      const version = Number(row.parametros_version);
      const group = groups.get(version) ?? emptyGroup(version);
      const scores = scoresOf(row.scores);
      const first = num(scores[0]?.score);
      const second = num(scores[1]?.score);
      if (first !== null) {
        group.s1 += first;
        group.gap += first - (second ?? 0);
        group.n += 1;
      }
      for (const score of scores) {
        const nivel = score.nivel;
        const delta = num(score.delta_e);
        if (delta === null) continue;
        if (nivel !== 'SKU' && nivel !== 'PRODUCTO' && nivel !== 'CATEGORIA') continue;
        group.delta[nivel].sum += delta;
        group.delta[nivel].count += 1;
      }
      groups.set(version, group);
    }

    const ordered = [...groups.values()].sort((a, b) => a.version - b.version);
    if (ordered.length === 0) {
      console.log('vision:shift: no hay capturas con scores; nada que comparar.');
      return;
    }

    console.log('version  n     s1 medio  gap medio  delta_e SKU  PRODUCTO  CATEGORIA');
    for (const group of ordered) {
      const divisor = Math.max(1, group.n);
      console.log(
        [
          String(group.version).padEnd(8),
          String(group.n).padEnd(5),
          format(group.n ? group.s1 / divisor : null).padEnd(10),
          format(group.n ? group.gap / divisor : null).padEnd(10),
          format(deltaMean(group, 'SKU')).padEnd(12),
          format(deltaMean(group, 'PRODUCTO')).padEnd(9),
          format(deltaMean(group, 'CATEGORIA')),
        ].join(' '),
      );
    }

    const previous = ordered[ordered.length - 2];
    const latest = ordered[ordered.length - 1];
    if (!previous || !latest) {
      console.log('vision:shift: solo hay una version de parametros; sin corrimiento que medir.');
      return;
    }

    console.log(
      `\ncorrimiento v${previous.version} -> v${latest.version} ` +
        `(solo lectura, ${latest.n} capturas comparadas)`,
    );
    const divisorBefore = Math.max(1, previous.n);
    const divisorAfter = Math.max(1, latest.n);
    console.log(
      `  s1       ${shift(previous.s1 / divisorBefore, latest.s1 / divisorAfter)}`,
    );
    console.log(
      `  gap      ${shift(previous.gap / divisorBefore, latest.gap / divisorAfter)}`,
    );
    for (const nivel of NIVELES) {
      console.log(`  delta_e ${nivel.padEnd(9)} ${shift(deltaMean(previous, nivel), deltaMean(latest, nivel))}`);
    }
    console.log('\nvision:shift: informe de solo lectura; no se escribio nada.');
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error('vision:shift: error', redactSecrets(message));
  process.exitCode = 1;
});
