import { describe, expect, it } from "vitest";
import { activeCountInLength, assessCandidate, mutationBudget } from "../src/creative/constraints";
import { generateCandidates, mutatePattern, proposeMutation } from "../src/creative/mutation";
import { canonicalPatternKey, deriveSeed } from "../src/creative/random";
import { presetPolicy, type FieldLock, type MutationRequest } from "../src/creative/types";
import { clearPattern, clonePattern, emptyPattern, type Note, type Pattern, type Step } from "../src/domain";
import { rng, scaleNotes } from "../src/generator";
import { requestOf } from "./creative-fixtures";

/** Copia de `p` con los pasos indicados sobrescritos. */
function edit(p: Pattern, edits: Record<number, Partial<Step>>): Pattern {
  const out = clonePattern(p);
  for (const [i, patch] of Object.entries(edits)) Object.assign(out.steps[Number(i)]!, patch);
  return out;
}

/** Todo en silencio salvo los pasos indicados. */
function silent(edits: Record<number, Partial<Step>> = {}, length = 16): Pattern {
  return edit({ ...clearPattern(emptyPattern()), length }, edits);
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

const SEEDS = Array.from({ length: 64 }, (_, i) => i);
const cMinor = scaleNotes("C", "menor-natural");
const free = presetPolicy("free", "C", "menor-natural");
const experimental = presetPolicy("experimental", "C", "menor-natural");

const request = requestOf(emptyPattern());
const rhythmExact = requestOf(
  edit(
    emptyPattern(),
    Object.fromEntries(Array.from({ length: 8 }, (_, i) => [2 * i + 1, { gate: "off" as const }])),
  ),
  { mode: "rhythm", intensity: 50 },
);
// Largo 7 con metadatos ocultos no canónicos (off y tie) y una cola arbitraria.
const legacyRequest = requestOf(
  edit(
    { ...emptyPattern(), length: 7 },
    {
      1: { gate: "off", note: "F", octave: 1, accent: true },
      3: { gate: "tie", note: "A", slide: true },
      9: { note: "C#", octave: -1, gate: "tie", accent: true },
      15: { note: "B", gate: "off", slide: true },
    },
  ),
);
const allStepLocks: FieldLock[] = Array.from({ length: 16 }, (_, index) => ({ index, field: "step" }));

/** Todas las reglas de salida que debe cumplir cualquier resultado, haya o no cambios. */
function expectSound(req: MutationRequest, pattern: Pattern): void {
  const assessed = assessCandidate(req, pattern);
  expect(assessed.violations).toEqual([]);
  expect(assessed.changedSteps.length).toBeLessThanOrEqual(mutationBudget(req));
  expect(pattern.length).toBe(req.source.length);
  expect(pattern.triplet).toBe(req.source.triplet);
  expect(pattern.steps.slice(req.source.length)).toEqual(req.source.steps.slice(req.source.length));
}

const runs = (req: MutationRequest) => SEEDS.map((seed) => mutatePattern({ ...req, seed }));

describe("generateCandidates", () => {
  const batch = generateCandidates(request);

  it("is reproducible", () => {
    expect(JSON.stringify(generateCandidates(request))).toBe(JSON.stringify(batch));
  });

  it("returns four distinct candidates that differ from the source", () => {
    expect(batch.candidates).toHaveLength(4);
    expect(new Set(batch.candidates.map((c) => canonicalPatternKey(c.pattern))).size).toBe(4);
    expect(
      batch.candidates.every((c) => canonicalPatternKey(c.pattern) !== canonicalPatternKey(request.source)),
    ).toBe(true);
    expect(batch.warnings).toEqual([]);
    for (const c of batch.candidates) expect(assessCandidate(request, c.pattern).valid).toBe(true);
  });

  it("replays every candidate from the recipe and its child seed", () => {
    expect(batch.recipe).toEqual({ ...request, algorithmVersion: "mutation-v1" });
    batch.candidates.forEach((c, slot) => {
      expect(Array.from({ length: 32 }, (_, a) => deriveSeed(request.seed, slot, a))).toContain(c.seed);
      expect(mutatePattern({ ...batch.recipe, seed: c.seed })).toEqual(c);
    });
    expect(mutatePattern({ ...request, seed: batch.candidates[0]!.seed }).pattern).toEqual(
      batch.candidates[0]!.pattern,
    );
  });

  it("returns the exact source for zero intensity", () => {
    const zero = generateCandidates({ ...legacyRequest, intensity: 0 });
    expect(zero.candidates).toEqual([
      {
        pattern: legacyRequest.source,
        changedSteps: [],
        exceptions: { outsideScaleSteps: [], densityDelta: 0 },
        warnings: [],
        algorithmVersion: "mutation-v1",
        seed: legacyRequest.seed,
      },
    ]);
    expect(zero.warnings).toEqual([]);
    expect(zero.candidates[0]!.pattern.steps[0]).not.toBe(legacyRequest.source.steps[0]);
  });

  it("returns nothing and warns when every step is locked", () => {
    const locked = generateCandidates({ ...request, locks: allStepLocks });
    expect(locked.candidates).toEqual([]);
    expect(locked.warnings).toEqual(["ALL_LOCKED", "NO_VIABLE_CANDIDATE", "INSUFFICIENT_VARIANTS"]);
    expect(mutatePattern({ ...request, locks: allStepLocks }).warnings).toEqual([
      "ALL_LOCKED",
      "NO_VIABLE_CANDIDATE",
    ]);
  });

  it("changes gates while keeping density exact", () => {
    const { candidates } = generateCandidates(rhythmExact);
    expect(
      candidates.some((c) => c.changedSteps.some((i) => c.pattern.steps[i]!.gate !== rhythmExact.source.steps[i]!.gate)),
    ).toBe(true);
    for (const c of candidates) {
      expectSound(rhythmExact, c.pattern);
      expect(activeCountInLength(c.pattern)).toBe(8);
    }
  });

  it("reports insufficient variants in a constrained space", () => {
    const req = requestOf(silent({ 2: { gate: "on" } }), {
      mode: "melody",
      intensity: 100,
      locks: [
        { index: 2, field: "pitch" },
        { index: 5, field: "gate" },
      ],
    });
    expect(generateCandidates(req).candidates).toEqual([]);

    const octaveOnly = requestOf(silent({ 2: { gate: "on", note: "C#" } }, 4), { mode: "expression" });
    const result = generateCandidates({ ...octaveOnly, intensity: 25 });
    expect(result.candidates).toHaveLength(2);
    expect(result.warnings).toEqual(["INSUFFICIENT_VARIANTS"]);
  });

  it("changes only the single modifiable pitch under partial locks", () => {
    const locks: FieldLock[] = Array.from({ length: 16 }, (_, index) => index)
      .filter((index) => index !== 6)
      .map((index) => ({ index, field: "pitch" }));
    const req = requestOf(emptyPattern(), { mode: "melody", locks });
    const { candidates } = generateCandidates(req);
    expect(candidates).toHaveLength(4);
    for (const c of candidates) {
      expect(c.changedSteps).toEqual([6]);
      expectSound(req, c.pattern);
    }
  });

  it("treats budget zero as no viable candidate", () => {
    const req = requestOf(emptyPattern(), { intensity: 5 });
    expect(generateCandidates(req).candidates).toEqual([]);
    expect(generateCandidates(req).warnings).toEqual(["NO_VIABLE_CANDIDATE", "INSUFFICIENT_VARIANTS"]);
    expect(mutatePattern(req).warnings).toEqual(["NO_VIABLE_CANDIDATE"]);
    expect(mutatePattern(req).pattern).toEqual(req.source);
  });

  it("matches the mutation-v1 golden batch for seed 42", () => {
    expect(JSON.stringify(batch)).toMatchInlineSnapshot(`"{"candidates":[{"pattern":{"steps":[{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":true,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":true,"gate":"on"},{"note":"C","octave":0,"accent":true,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"A#","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"}],"length":16,"triplet":false},"changedSteps":[3,7,8,14],"exceptions":{"outsideScaleSteps":[],"densityDelta":0},"warnings":[],"algorithmVersion":"mutation-v1","seed":2581720956},{"pattern":{"steps":[{"note":"C","octave":0,"accent":true,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":true,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":true,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":true,"slide":false,"gate":"on"}],"length":16,"triplet":false},"changedSteps":[0,4,8,15],"exceptions":{"outsideScaleSteps":[],"densityDelta":0},"warnings":[],"algorithmVersion":"mutation-v1","seed":2094826994},{"pattern":{"steps":[{"note":"C","octave":0,"accent":true,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":true,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":true,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"tie"}],"length":16,"triplet":false},"changedSteps":[0,8,14,15],"exceptions":{"outsideScaleSteps":[],"densityDelta":0},"warnings":[],"algorithmVersion":"mutation-v1","seed":2628185060},{"pattern":{"steps":[{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"F","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"G#","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":-1,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":true,"gate":"on"}],"length":16,"triplet":false},"changedSteps":[2,4,10,15],"exceptions":{"outsideScaleSteps":[],"densityDelta":0},"warnings":[],"algorithmVersion":"mutation-v1","seed":3375597684}],"warnings":[],"recipe":{"source":{"steps":[{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"},{"note":"C","octave":0,"accent":false,"slide":false,"gate":"on"}],"length":16,"triplet":false},"seed":42,"intensity":25,"mode":"mixed","locks":[],"policy":{"harmony":{"mode":"strict","tonic":"C","scale":"menor-natural","maxNewOutsideScale":0},"density":{"mode":"exact","maxDelta":0}},"algorithmVersion":"mutation-v1"}}"`);
  });
});

describe("mutatePattern", () => {
  it("never exceeds a 25 percent budget", () => {
    const results = runs(request);
    for (const r of results) {
      expect(r.changedSteps.length).toBeLessThanOrEqual(4);
      expectSound(request, r.pattern);
      expect(r.changedSteps).toEqual(assessCandidate(request, r.pattern).changedSteps);
      expect(r.exceptions).toEqual(assessCandidate(request, r.pattern).exceptions);
    }
    expect(results.some((r) => r.changedSteps.length === 4)).toBe(true);
  });

  it.each([
    ["length 1", requestOf({ ...emptyPattern(), length: 1 }, { intensity: 100, policy: free })],
    [
      "length 5 triplet",
      requestOf(
        edit({ ...emptyPattern(), length: 5, triplet: true }, { 1: { gate: "tie" }, 7: { gate: "tie" } }),
        { intensity: 100, policy: free },
      ),
    ],
  ])("keeps format and tail for %s", (_, req) => {
    const results = runs(req);
    for (const r of results) expectSound(req, r.pattern);
    expect(results.some((r) => r.changedSteps.length > 0)).toBe(true);
  });

  it("cannot add notes to a silent pattern with exact density", () => {
    const req = requestOf(silent(), { intensity: 100 });
    for (const r of runs(req)) expect(r.pattern).toEqual(req.source);
    expect(generateCandidates(req).candidates).toEqual([]);
  });

  it("has no legal swap for one active attack with every other gate locked", () => {
    const locks: FieldLock[] = Array.from({ length: 15 }, (_, i) => ({ index: i + 1, field: "gate" }));
    const req = requestOf(silent({ 0: { gate: "on" } }), { mode: "rhythm", intensity: 100, locks });
    for (const r of runs(req)) {
      expect(r.pattern).toEqual(req.source);
      expect(r.warnings).toEqual(["NO_VIABLE_CANDIDATE"]);
    }
  });

  const newNotes = (req: MutationRequest, p: Pattern): Note[] =>
    assessCandidate(req, p).exceptions.outsideScaleSteps.map((i) => p.steps[i]!.note);

  it("strict introduces no out-of-scale note", () => {
    const req = requestOf(emptyPattern(), { intensity: 100, mode: "melody" });
    for (const r of runs(req)) {
      expect(r.exceptions.outsideScaleSteps).toEqual([]);
      expect(r.pattern.steps.every((s) => cMinor.includes(s.note))).toBe(true);
    }
  });

  it("bounded permits but does not force exceptions", () => {
    const req = requestOf(emptyPattern(), { intensity: 25, mode: "melody", policy: experimental });
    const counts = runs(req).map((r) => newNotes(req, r.pattern).length);
    expect(Math.max(...counts)).toBeGreaterThan(0);
    expect(Math.max(...counts)).toBeLessThanOrEqual(2);
    expect(counts).toContain(0);
  });

  it("free produces at least one chromatic change over 64 seeds", () => {
    const req = requestOf(emptyPattern(), { mode: "melody", policy: free });
    expect(runs(req).some((r) => newNotes(req, r.pattern).length > 0)).toBe(true);
  });

  it.each([
    ["rhythm", ["gate"]],
    ["melody", ["note", "octave"]],
    ["expression", ["accent", "slide"]],
  ] as const)("%s mode changes its own fields on a varied source", (mode, fields) => {
    const source = edit(emptyPattern(), {
      1: { gate: "off" },
      2: { gate: "tie" },
      5: { note: "G", accent: true },
      6: { gate: "off" },
    });
    const req = requestOf(source, { mode, intensity: 50, policy: free });
    const results = runs(req);
    for (const r of results) expectSound(req, r.pattern);
    for (const field of fields) {
      expect(results.some((r) => r.changedSteps.some((i) => r.pattern.steps[i]![field] !== source.steps[i]![field]))).toBe(
        true,
      );
    }
  });

  it("repairs a dependent tie inside the same proposal and counts it", () => {
    const req = requestOf(silent({ 0: { gate: "on" }, 1: { gate: "tie" } }, 2), { mode: "melody", intensity: 100 });
    for (const r of runs(req)) {
      expect(r.changedSteps).toEqual([0, 1]);
      expect(r.pattern.steps[1]!.note).toBe(r.pattern.steps[0]!.note);
      expect(r.pattern.steps[1]!.octave).toBe(r.pattern.steps[0]!.octave);
    }
    // Con presupuesto 1 la reparación no entra: no hay cambio posible.
    for (const r of runs({ ...req, intensity: 50 })) expect(r.pattern).toEqual(req.source);
  });

  it("silences an orphaned circular tie in the same proposal", () => {
    // Loop de 2: el tie inicial prolonga el último paso.
    const req = requestOf(silent({ 0: { gate: "tie" }, 1: { gate: "on" } }, 2), {
      mode: "rhythm",
      intensity: 100,
      policy: free,
      locks: [{ index: 0, field: "gate" }],
    });
    const free0 = { ...req, locks: [] };
    for (const r of runs(free0)) expectSound(free0, r.pattern);
    const next = SEEDS.map((seed) => proposeMutation(free0, free0.source, rng(seed)));
    expect(next.some((p) => p?.steps[0]!.gate === "off" && p.steps[1]!.gate === "off")).toBe(true);
    // Con el gate del tie bloqueado, esa reparación se rechaza.
    for (const r of runs(req)) expect(r.pattern.steps[0]!.gate).toBe("tie");
  });

  it("never rewrites hidden metadata or the tail of a legacy pattern", () => {
    for (const intensity of [25, 100]) {
      const req = { ...legacyRequest, intensity };
      for (const r of runs(req)) {
        expectSound(req, r.pattern);
        for (let i = 0; i < 16; i++) {
          if (!r.changedSteps.includes(i)) expect(r.pattern.steps[i]).toEqual(req.source.steps[i]);
        }
      }
    }
  });

  it("respects every kind of lock", () => {
    const locks: FieldLock[] = [
      { index: 0, field: "step" },
      { index: 1, field: "pitch" },
      { index: 2, field: "gate" },
      { index: 3, field: "accent" },
      { index: 4, field: "slide" },
    ];
    const req = requestOf(edit(emptyPattern(), { 1: { gate: "tie" }, 7: { gate: "off" } }), {
      locks,
      intensity: 100,
      policy: free,
    });
    for (const r of runs(req)) expectSound(req, r.pattern);
  });

  it("neither mutates a frozen input nor shares objects with it", () => {
    const frozen = deepFreeze(requestOf(emptyPattern(), { locks: [{ index: 0, field: "step" }] }));
    const before = JSON.stringify(frozen);
    const batch = generateCandidates(frozen);
    const results = [
      mutatePattern(frozen),
      mutatePattern({ ...frozen, intensity: 0 }),
      mutatePattern({ ...frozen, locks: allStepLocks }),
      ...batch.candidates,
    ];
    for (const r of results) {
      expect(r.pattern).not.toBe(frozen.source);
      expect(r.pattern.steps.some((s, i) => s === frozen.source.steps[i])).toBe(false);
    }
    expect(batch.recipe.source).not.toBe(frozen.source);
    expect(batch.recipe.source.steps[0]).not.toBe(frozen.source.steps[0]);
    expect(JSON.stringify(frozen)).toBe(before);
  });

  it("does not depend on key or lock order", () => {
    const locks: FieldLock[] = [
      { index: 3, field: "gate" },
      { index: 0, field: "pitch" },
    ];
    const base = requestOf(emptyPattern(), { locks });
    const reverse = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).reverse()) as T;
    const shuffled = reverse({
      ...base,
      locks: [...locks].reverse().map(reverse),
      source: reverse({ ...base.source, steps: base.source.steps.map(reverse) }),
      policy: reverse({ harmony: reverse(base.policy.harmony), density: reverse(base.policy.density) }),
    });
    expect(JSON.stringify(generateCandidates(shuffled))).toBe(JSON.stringify(generateCandidates(base)));
  });

  it("rejects an invalid request", () => {
    expect(() => mutatePattern({ ...request, seed: -1 })).toThrow(/seed/);
  });
});

describe("proposeMutation", () => {
  it("returns a valid new pattern or null, without touching current", () => {
    const random = rng(7);
    const current = deepFreeze(emptyPattern());
    const proposals = Array.from({ length: 32 }, () => proposeMutation(request, current, random));
    for (const p of proposals) if (p) expectSound(request, p);
    expect(proposals.some((p) => p !== null)).toBe(true);
  });

  it("never reverts to fewer changed positions", () => {
    const random = rng(7);
    const req = requestOf(emptyPattern(), { mode: "expression", intensity: 100 });
    let current = req.source;
    let count = 0;
    for (let i = 0; i < 200; i++) {
      const next = proposeMutation(req, current, random);
      if (!next) continue;
      expect(canonicalPatternKey(next)).not.toBe(canonicalPatternKey(current));
      const changed = assessCandidate(req, next).changedSteps.length;
      expect(changed).toBeGreaterThanOrEqual(count);
      [current, count] = [next, changed];
    }
    expect(count).toBe(16);
  });

  it("returns null without eligible operations", () => {
    expect(proposeMutation({ ...request, locks: allStepLocks }, request.source, rng(1))).toBeNull();
  });
});
