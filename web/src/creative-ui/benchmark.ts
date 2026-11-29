// Diagnóstico de rendimiento de `generateCandidates` (A1-AC12). Solo desarrollo: lo carga
// `creative-benchmark.html`, que `vite build` no incluye (la entrada de producción es index.html).

import { generateCandidates } from "../creative/mutation";
import { presetPolicy, type FieldLock, type MutationRequest } from "../creative/types";
import { generate } from "../generator";

export interface BenchmarkResult {
  p50: number;
  p95: number;
  max: number;
  candidateCounts: number[];
}

/** Percentil por rango más cercano: el elemento de rango ceil(p/100 * n) del orden ascendente. */
export function nearestRank(values: readonly number[], percentile: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((percentile / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1]!;
}

export function summarizeDurations(durations: readonly number[]): { p50: number; p95: number; max: number } {
  return { p50: nearestRank(durations, 50), p95: nearestRank(durations, 95), max: nearestRank(durations, 100) };
}

/** Pedidos precreados (la construcción no se mide); la muestra i usa `requests[i % n]`, o sea la serie de semillas. */
export function runMutationBenchmark(requests: MutationRequest[], warmups: number, samples: number): BenchmarkResult {
  const durations: number[] = [];
  const candidateCounts: number[] = [];
  for (let i = 0; i < warmups + samples; i++) {
    const request = requests[i % requests.length]!;
    const start = performance.now();
    const batch = generateCandidates(request);
    const elapsed = performance.now() - start;
    if (i < warmups) continue;
    durations.push(elapsed);
    candidateCounts.push(batch.candidates.length);
  }
  return { ...summarizeDurations(durations), candidateCounts };
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

const SEED_SERIES = Array.from({ length: 50 }, (_, i) => 42 + i);

/** Fixtures A1: fuente de `generate` (C menor, acid-techno, densidad 0.7, semilla 42), patrón A de 16 pasos, congelada. */
export function benchmarkFixtures(): { representative: MutationRequest[]; restrictive: MutationRequest[] } {
  const source = deepFreeze(
    generate({ tonic: "C", scale: "menor-natural", density: 0.7, style: "acid-techno", seed: 42 }).patterns.A,
  );
  const locks: FieldLock[] = Array.from({ length: 14 }, (_, index) => ({ index, field: "step" }));
  return {
    representative: SEED_SERIES.map((seed) => ({
      source,
      seed,
      intensity: 50,
      mode: "mixed",
      locks: [],
      policy: presetPolicy("strict", "C", "menor-natural"),
    })),
    restrictive: SEED_SERIES.map((seed) => ({
      source,
      seed,
      intensity: 100,
      mode: "mixed",
      locks,
      policy: presetPolicy("experimental", "C", "menor-natural"),
    })),
  };
}

export function runBenchmarkSuite(): { representative: BenchmarkResult; restrictive: BenchmarkResult } {
  const { representative, restrictive } = benchmarkFixtures();
  return {
    representative: runMutationBenchmark(representative, 20, 200),
    restrictive: runMutationBenchmark(restrictive, 20, 200),
  };
}
