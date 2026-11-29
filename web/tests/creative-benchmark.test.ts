import { describe, expect, it } from "vitest";
import {
  benchmarkFixtures,
  nearestRank,
  runMutationBenchmark,
  summarizeDurations,
} from "../src/creative-ui/benchmark";

// Diagnóstico de rendimiento: estos tests cubren la aritmética y el contrato, no tiempos de reloj.
describe("nearestRank", () => {
  it("returns the nearest-rank percentile of 1..200", () => {
    const durations = Array.from({ length: 200 }, (_, i) => i + 1);
    expect(nearestRank(durations, 50)).toBe(100);
    expect(nearestRank(durations, 95)).toBe(190);
    expect(nearestRank(durations, 100)).toBe(200);
  });

  it("sorts without mutating the input", () => {
    const input = [5, 1, 4, 2, 3];
    expect(nearestRank(input, 50)).toBe(3);
    expect(input).toEqual([5, 1, 4, 2, 3]);
  });

  it("summarizes p50, p95 and max of unsorted durations", () => {
    const durations = Array.from({ length: 200 }, (_, i) => 200 - i);
    expect(summarizeDurations(durations)).toEqual({ p50: 100, p95: 190, max: 200 });
  });
});

describe("runMutationBenchmark", () => {
  const { representative } = benchmarkFixtures();

  it("excludes warmups, takes exactly the requested samples and leaves requests intact", () => {
    const before = JSON.stringify(representative);
    const result = runMutationBenchmark(representative, 20, 200);
    expect(result.candidateCounts).toHaveLength(200);
    expect(result.p50).toBeLessThanOrEqual(result.p95);
    expect(result.p95).toBeLessThanOrEqual(result.max);
    expect(JSON.stringify(representative)).toBe(before);
  });

  it("builds the exact A1 fixtures", () => {
    const { representative: rep, restrictive } = benchmarkFixtures();
    expect(rep.length).toBeGreaterThan(1);
    for (const r of rep) {
      expect(r.source.length).toBe(16);
      expect(r.intensity).toBe(50);
      expect(r.mode).toBe("mixed");
      expect(r.locks).toEqual([]);
      expect(r.policy.harmony.mode).toBe("strict");
    }
    for (const r of restrictive) {
      expect(r.intensity).toBe(100);
      expect(r.locks).toHaveLength(14);
      expect(r.locks.every((l) => l.field === "step")).toBe(true);
      expect(r.policy.harmony.mode).toBe("bounded");
    }
    expect(new Set(rep.map((r) => r.seed)).size).toBe(rep.length);
  });
});
