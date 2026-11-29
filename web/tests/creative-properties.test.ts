// Propiedades masivas de `mutation-v1` sobre las semillas 0..999. El oráculo de referencia de este archivo
// no usa constraints.ts: `assessCandidate`, `diffSteps` y `mutationBudget` se contrastan contra él.

import { describe, expect, it, vi } from "vitest";
import { assessCandidate, diffSteps, mutationBudget } from "../src/creative/constraints";
import { generateCandidates } from "../src/creative/mutation";
import { deriveSeed } from "../src/creative/random";
import {
  presetPolicy,
  type CreativePolicy,
  type FieldLock,
  type LockField,
  type MutationBatch,
  type MutationMode,
  type MutationRequest,
} from "../src/creative/types";
import { NOTES, parsePattern, resolveTies, type Note, type Pattern, type Step } from "../src/domain";
import { rng, type ScaleId } from "../src/generator";
import { requestOf } from "./creative-fixtures";

// Espías que delegan en la implementación real: solo cuentan llamadas.
vi.mock("../src/creative/constraints", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/creative/constraints")>();
  return { ...actual, assessCandidate: vi.fn(actual.assessCandidate) };
});
vi.mock("../src/creative/random", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/creative/random")>();
  return { ...actual, deriveSeed: vi.fn(actual.deriveSeed) };
});

// ---------------------------------------------------------------------------------------------- fixtures

const SEED_COUNT = 1000;
const SHAPES = ["rest", "on", "circular", "tie-after-off", "mixed", "noncanonical", "all-tie"] as const;
type Shape = (typeof SHAPES)[number];
const MODES: readonly MutationMode[] = ["rhythm", "melody", "expression", "mixed"];
const INTENSITIES = [0, 25, 50, 100] as const;
const TONICS: readonly Note[] = ["C", "D#", "F#", "A"];
const SCALE_IDS: readonly ScaleId[] = ["menor-natural", "frigio", "dorico", "menor-armonica"];
const POLICIES: readonly ((tonic: Note, scale: ScaleId) => CreativePolicy)[] = [
  (t, s) => presetPolicy("strict", t, s),
  (t, s) => presetPolicy("experimental", t, s),
  (t, s) => presetPolicy("free", t, s),
  (tonic, scale) => ({
    harmony: { mode: "bounded", tonic, scale, maxNewOutsideScale: 1 },
    density: { mode: "exact", maxDelta: 0 },
  }),
  (tonic, scale) => ({
    harmony: { mode: "strict", tonic, scale, maxNewOutsideScale: 0 },
    density: { mode: "free", maxDelta: 0 },
  }),
];
const LOCK_SETS = ["none", "scattered", "tie-pitch", "tie-step", "all-gate", "all-step"] as const;
type LockSet = (typeof LOCK_SETS)[number];
const LOCK_FIELD_IDS: readonly LockField[] = ["step", "pitch", "gate", "accent", "slide"];

const choose = <T>(r: () => number, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;

function randomStep(r: () => number, gate: Step["gate"]): Step {
  return { note: choose(r, NOTES), octave: choose(r, [-1, 0, 1] as const), accent: r() < 0.4, slide: r() < 0.4, gate };
}

const rest = (): Step => ({ note: "C", octave: 0, accent: false, slide: false, gate: "off" });

/** Dentro del largo según la forma; fuera del largo, siempre datos arbitrarios que deben quedar intactos. */
function sourceOf(r: () => number, shape: Shape, length: number): Pattern {
  const anyGate = () => choose(r, ["on", "off", "tie"] as const);
  const gates: Step["gate"][] = Array.from({ length }, (_, i) => {
    switch (shape) {
      case "rest":
        return "off";
      case "on":
        return "on";
      case "all-tie":
        return "tie";
      case "circular":
        return i === length - 1 ? "on" : i === 0 ? "tie" : anyGate();
      case "tie-after-off":
        return (["on", "off", "tie", "tie"] as const)[i % 4]!;
      default:
        return anyGate();
    }
  });
  const steps = gates.map((gate) => randomStep(r, gate));
  if (shape !== "noncanonical") {
    // Forma canónica circular: silencios limpios y cada `tie` audible con la nota que prolonga.
    for (const [i, s] of steps.entries()) {
      if (s.gate === "off") steps[i] = rest();
      if (s.gate === "tie") Object.assign(s, { accent: false, slide: false });
    }
    resolveTiesKeepingGates(steps);
  }
  while (steps.length < 16) steps.push(randomStep(r, anyGate()));
  return { steps, length, triplet: r() < 0.5 };
}

/** Escribe la nota en los `tie` que suenan, sin convertir en silencio a los huérfanos. */
function resolveTiesKeepingGates(steps: Step[]): void {
  const copy = steps.map((s) => ({ ...s }));
  resolveTies(copy);
  for (const [i, s] of steps.entries()) {
    if (s.gate === "tie" && copy[i]!.gate === "tie") Object.assign(s, copy[i]);
  }
}

function locksOf(r: () => number, set: LockSet, source: Pattern): FieldLock[] {
  const indices = Array.from({ length: source.length }, (_, i) => i);
  const ties = indices.filter((i) => source.steps[i]!.gate === "tie");
  switch (set) {
    case "none":
      return [];
    case "scattered":
      return Array.from({ length: 1 + Math.floor(r() * 6) }, () => ({
        index: Math.floor(r() * 16),
        field: choose(r, LOCK_FIELD_IDS),
      }));
    case "tie-pitch":
      return ties.map((index) => ({ index, field: "pitch" }));
    case "tie-step":
      return ties.filter(() => r() < 0.7).map((index) => ({ index, field: "step" }));
    case "all-gate":
      return indices.map((index) => ({ index, field: "gate" }));
    case "all-step":
      return indices.map((index) => ({ index, field: "step" }));
  }
}

/** Radix mixto: forma × modo × política × intensidad se recorre entero cada 560 semillas. */
function describeFixture(seed: number) {
  const r = rng(seed ^ 0x5eed);
  const shape = SHAPES[seed % 7]!;
  const mode = MODES[Math.floor(seed / 7) % 4]!;
  const policyIndex = Math.floor(seed / 28) % 5;
  const intensity = INTENSITIES[Math.floor(seed / 140) % 4]!;
  const length = 1 + (seed % 16);
  const source = sourceOf(r, shape, length);
  // `all-step` anula la mutación: se usa con menos frecuencia que el resto.
  const lockSet = r() < 0.04 ? "all-step" : choose(r, LOCK_SETS.slice(0, -1));
  const policy = POLICIES[policyIndex]!(choose(r, TONICS), choose(r, SCALE_IDS));
  const request = requestOf(source, {
    seed,
    intensity,
    mode,
    policy,
    locks: locksOf(r, lockSet, source),
  });
  return { shape, mode, policyIndex, intensity, length, lockSet, request };
}

const propertyFixture = (seed: number): MutationRequest => describeFixture(seed).request;

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

// ------------------------------------------------------------------------------------ oráculo de referencia

const REF_SCALES: Record<ScaleId, readonly number[]> = {
  "menor-natural": [0, 2, 3, 5, 7, 8, 10],
  frigio: [0, 1, 3, 5, 7, 8, 10],
  dorico: [0, 2, 3, 5, 7, 9, 10],
  "menor-armonica": [0, 2, 3, 5, 7, 8, 11],
};
const REF_LOCKED: Record<LockField, readonly (keyof Step)[]> = {
  step: ["note", "octave", "gate", "accent", "slide"],
  pitch: ["note", "octave"],
  gate: ["gate"],
  accent: ["accent"],
  slide: ["slide"],
};

/** Reproduce el loop dos veces hacia adelante; la segunda vuelta es lo que suena en régimen. */
function refAudible(p: Pattern, length: number): (string | null)[] {
  const heard: (string | null)[] = [];
  let sounding: string | null = null;
  for (let t = 0; t < 2 * length; t++) {
    const s = p.steps[t % length]!;
    if (s.gate === "on") sounding = `${s.note}${s.octave}`;
    if (s.gate === "off") sounding = null;
    heard[t % length] = sounding;
  }
  return heard;
}

const refKey = (s: Step) => `${s.note}|${s.octave}|${s.gate}|${s.accent}|${s.slide}`;
const refPatternKey = (p: Pattern) => `${p.length}|${p.triplet}|${p.steps.map(refKey).join(";")}`;
const refDiff = (a: Pattern, b: Pattern) =>
  Array.from({ length: 16 }, (_, i) => i).filter((i) => refKey(a.steps[i]!) !== refKey(b.steps[i]!));
const refDensity = (p: Pattern, length: number) => p.steps.filter((s, i) => i < length && s.gate !== "off").length;
const refBudget = (req: MutationRequest) => Math.floor((req.intensity * req.source.length) / 100);

/** Devuelve las reglas rotas por `result`, para que un fallo diga cuál, en qué paso. */
function refProblems(req: MutationRequest, result: MutationBatch["candidates"][number]): string[] {
  const { source, locks, mode, policy } = req;
  const { pattern } = result;
  const problems: string[] = [];
  const bad = (broken: boolean, what: string) => {
    if (broken) problems.push(what);
  };
  const changed = refDiff(source, pattern);
  const before = refAudible(source, source.length);
  const after = refAudible(pattern, source.length);

  bad(pattern.length !== source.length || pattern.triplet !== source.triplet, "structure");
  bad(changed.some((i) => i >= source.length), "inactive tail");
  bad(changed.length > refBudget(req), "budget");

  for (const { index, field } of locks) {
    const from = source.steps[index]!;
    bad(REF_LOCKED[field].some((f) => from[f] !== pattern.steps[index]![f]), `lock ${field}@${index}`);
    if ((field === "pitch" || field === "step") && from.gate === "tie" && index < source.length) {
      bad(before[index] !== after[index], `tie lock@${index}`);
    }
  }

  for (let i = 0; i < source.length; i++) {
    const from = source.steps[i]!;
    const to = pattern.steps[i]!;
    const isChanged = changed.includes(i);
    const gate = from.gate !== to.gate;
    const pitch = from.note !== to.note || from.octave !== to.octave;
    const flags = from.accent !== to.accent || from.slide !== to.slide;
    if (to.gate === "tie" && (isChanged || before[i] !== after[i])) {
      bad(after[i] !== `${to.note}${to.octave}`, `stale or orphan tie@${i}`);
      // Un `tie` nuevo no lleva flags que no tuviera el origen como `tie`.
      if (from.gate !== "tie") bad(to.accent || to.slide, `new tie with flags@${i}`);
      else bad((to.accent && !from.accent) || (to.slide && !from.slide), `tie gained flags@${i}`);
    }
    if (!isChanged) continue;
    if (to.gate === "off") bad(refKey(to) !== refKey(rest()), `dirty rest@${i}`);
    // Un `tie` existente solo acompaña en nota y octava al cambio audible.
    const follow = !gate && to.gate === "tie" && !flags && before[i] !== after[i];
    if (!gate && to.gate !== "on") bad(!follow, `hidden edit@${i}`);
    if (mode === "rhythm") bad(!gate && !follow, `rhythm mode@${i}`);
    if (mode === "melody") bad(gate || flags, `melody mode@${i}`);
    if (mode === "expression") bad(gate || pitch || to.gate !== "on", `expression mode@${i}`);
  }

  const scale = REF_SCALES[policy.harmony.scale].map((n) => NOTES[(NOTES.indexOf(policy.harmony.tonic) + n) % 12]!);
  const outside = Array.from({ length: source.length }, (_, i) => i).filter((i) => {
    const from = source.steps[i]!;
    const to = pattern.steps[i]!;
    const newAttack = to.gate === "on" && (from.gate !== "on" || from.note !== to.note || from.octave !== to.octave);
    return newAttack && !scale.includes(to.note);
  });
  const delta = refDensity(pattern, source.length) - refDensity(source, source.length);
  const { harmony, density } = policy;
  bad(harmony.mode === "strict" && outside.length > 0, "strict harmony");
  bad(harmony.mode === "bounded" && outside.length > harmony.maxNewOutsideScale, "bounded harmony");
  bad(density.mode === "exact" && delta !== 0, "exact density");
  bad(density.mode === "bounded" && Math.abs(delta) > density.maxDelta, "bounded density");
  bad(JSON.stringify(result.exceptions.outsideScaleSteps) !== JSON.stringify(outside), "outside-scale report");
  bad(result.exceptions.densityDelta !== delta, "density report");
  bad(JSON.stringify(result.changedSteps) !== JSON.stringify(changed), "changed-steps report");
  return problems;
}

function refAllLocked({ source, mode, locks }: MutationRequest): boolean {
  const fields: Record<MutationMode, readonly LockField[]> = {
    rhythm: ["gate"],
    melody: ["pitch"],
    expression: ["accent", "slide"],
    mixed: ["pitch", "gate", "accent", "slide"],
  };
  return Array.from({ length: source.length }, (_, i) => i).every((i) =>
    fields[mode].every((f) => locks.some((l) => l.index === i && (l.field === f || l.field === "step"))),
  );
}

// ------------------------------------------------------------------------------------------------- pruebas

const BLOCK = 100;
const BLOCKS = Array.from({ length: SEED_COUNT / BLOCK }, (_, b) => [b * BLOCK, (b + 1) * BLOCK - 1] as const);

describe("cobertura de las fixtures", () => {
  const all = Array.from({ length: SEED_COUNT }, (_, seed) => describeFixture(seed));
  const distinct = (key: (f: (typeof all)[number]) => unknown) => new Set(all.map(key)).size;

  it("recorre cada combinación de forma, modo, política e intensidad", () => {
    expect(distinct((f) => f.request.seed)).toBe(SEED_COUNT);
    expect(distinct((f) => `${f.shape}|${f.mode}|${f.policyIndex}|${f.intensity}`)).toBe(7 * 4 * 5 * 4);
  });

  it("recorre largos, tresillo y locks", () => {
    expect(distinct((f) => f.length)).toBe(16);
    expect(distinct((f) => `${f.shape}|${f.length}`)).toBe(7 * 16);
    expect(distinct((f) => `${f.mode}|${f.request.source.triplet}`)).toBe(8);
    expect(distinct((f) => `${f.mode}|${f.lockSet}`)).toBe(4 * LOCK_SETS.length);
  });

  it("es determinista", () => {
    for (let seed = 0; seed < 32; seed++) expect(propertyFixture(seed)).toEqual(propertyFixture(seed));
  });
});

describe("propiedades sobre 1000 semillas", () => {
  const tally = { candidates: 0, empty: 0, insufficient: 0, tieLocked: 0, followedTies: 0, outside: 0, density: 0 };
  // Candidatos con intensidad mayor que cero, por categoría de la fixture.
  const byMode = new Map<MutationMode, number>();
  const byPolicy = new Map<number, number>();
  const byIntensity = new Map<number, number>();
  const byShape = new Map<Shape, number>();
  const byLockSet = new Map<LockSet, number>();
  const add = <K,>(counts: Map<K, number>, key: K, n: number) => counts.set(key, (counts.get(key) ?? 0) + n);

  it.each(BLOCKS)(
    "semillas %i a %i",
    (first, last) => {
      for (let seed = first; seed <= last; seed++) {
        const fixture = describeFixture(seed);
        const req = deepFreeze(fixture.request);
        const context = `seed ${seed}`;
        const before = JSON.stringify(req);
        vi.mocked(assessCandidate).mockClear();
        vi.mocked(deriveSeed).mockClear();
        const batch = generateCandidates(req);

        // Cota de trabajo por conteo: 4 candidatos × 32 intentos × (32 propuestas + 1 evaluación final).
        const derived = vi.mocked(deriveSeed).mock.calls;
        expect(derived.length, context).toBeLessThanOrEqual(4 * 32);
        expect(derived.every(([, slot, attempt]) => slot < 4 && attempt < 32), context).toBe(true);
        expect(vi.mocked(assessCandidate).mock.calls.length, context).toBeLessThanOrEqual(4 * 32 * 33);

        expect(JSON.stringify(req), context).toBe(before);
        expect(batch.candidates.length, context).toBeLessThanOrEqual(4);
        for (const c of batch.candidates) {
          expect(parsePattern(c.pattern), context).toEqual(c.pattern);
          expect(assessCandidate(req, c.pattern).valid, context).toBe(true);
          expect(c.changedSteps, context).toEqual(diffSteps(req.source, c.pattern));
          expect(c.changedSteps.length, context).toBeLessThanOrEqual(mutationBudget(req));
          expect(c.pattern.steps.slice(req.source.length), context).toEqual(req.source.steps.slice(req.source.length));
          expect(c.pattern.length, context).toBe(req.source.length);
          expect(c.pattern.triplet, context).toBe(req.source.triplet);
          expect(mutationBudget(req), context).toBe(refBudget(req));
          expect(refProblems(req, c), context).toEqual([]);
          expect(c.algorithmVersion, context).toBe("mutation-v1");
        }

        const keys = batch.candidates.map((c) => refPatternKey(c.pattern));
        expect(new Set(keys).size, context).toBe(keys.length);

        if (req.intensity === 0) {
          expect(batch.candidates, context).toHaveLength(1);
          expect(batch.candidates[0]!.pattern, context).toEqual(req.source);
          expect(batch.candidates[0]!.changedSteps, context).toEqual([]);
          expect(batch.candidates[0]!.exceptions, context).toEqual({ outsideScaleSteps: [], densityDelta: 0 });
          expect(batch.candidates[0]!.warnings, context).toEqual([]);
          expect(batch.warnings, context).toEqual([]);
        } else {
          expect(keys, context).not.toContain(refPatternKey(req.source));
          const locked = refAllLocked(req);
          const n = batch.candidates.length;
          if (locked || refBudget(req) === 0) expect(n, context).toBe(0);
          expect(batch.warnings, context).toEqual([
            ...(locked ? ["ALL_LOCKED"] : []),
            ...(n === 0 ? ["NO_VIABLE_CANDIDATE"] : []),
            ...(n < 4 ? ["INSUFFICIENT_VARIANTS"] : []),
          ]);
          tally.empty += Number(n === 0);
          tally.insufficient += Number(n > 0 && n < 4);
          tally.candidates += n;
          add(byMode, fixture.mode, n);
          add(byPolicy, fixture.policyIndex, n);
          add(byIntensity, fixture.intensity, n);
          add(byShape, fixture.shape, n);
          add(byLockSet, fixture.lockSet, n);
          const heard = refAudible(req.source, req.source.length);
          for (const c of batch.candidates) {
            const now = refAudible(c.pattern, req.source.length);
            tally.followedTies += Number(
              c.changedSteps.some((i) => req.source.steps[i]!.gate === "tie" && heard[i] !== now[i]),
            );
            tally.tieLocked += Number(
              req.locks.some(
                (l) =>
                  (l.field === "pitch" || l.field === "step") &&
                  l.index < req.source.length &&
                  req.source.steps[l.index]!.gate === "tie",
              ),
            );
            tally.outside += Number(c.exceptions.outsideScaleSteps.length > 0);
            tally.density += Number(c.exceptions.densityDelta !== 0);
          }
        }
      }
    },
    120_000,
  );

  // Depende de los bloques anteriores: evita que las propiedades pasen sin candidatos que mirar.
  it("las propiedades se ejercitaron con candidatos reales en cada categoría", () => {
    const categories = { byMode, byPolicy, byIntensity, byShape, byLockSet };
    console.info("creative-properties", {
      ...tally,
      ...Object.fromEntries(Object.entries(categories).map(([name, counts]) => [name, Object.fromEntries(counts)])),
    });
    for (const mode of MODES) expect(byMode.get(mode), mode).toBeGreaterThan(0);
    for (const i of POLICIES.keys()) expect(byPolicy.get(i), `policy ${i}`).toBeGreaterThan(0);
    for (const i of INTENSITIES.filter((v) => v > 0)) expect(byIntensity.get(i), `intensity ${i}`).toBeGreaterThan(0);
    for (const shape of SHAPES) expect(byShape.get(shape), shape).toBeGreaterThan(0);
    // `all-step` no deja nada por editar: es la única categoría vacía por construcción.
    for (const set of LOCK_SETS.filter((l) => l !== "all-step")) expect(byLockSet.get(set), set).toBeGreaterThan(0);
    expect(byLockSet.get("all-step"), "all-step").toBe(0);
    for (const [name, count] of Object.entries(tally)) expect(count, name).toBeGreaterThan(0);
  });
});

// Controles negativos: patrones armados a mano, cada uno con una regla rota, que el oráculo debe señalar.
describe("el oráculo de referencia detecta violaciones", () => {
  const on = (note: Note): Step => ({ note, octave: 0, accent: false, slide: false, gate: "on" });
  // Loop de 4: on C / tie C / on D / off. El resto es tail.
  const source: Pattern = {
    steps: [on("C"), { ...on("C"), gate: "tie" }, on("D"), ...Array.from({ length: 13 }, rest)],
    length: 4,
    triplet: false,
  };
  const free = presetPolicy("free", "C", "menor-natural");
  const strict = presetPolicy("strict", "C", "menor-natural");
  const open = (overrides: Partial<MutationRequest> = {}) =>
    requestOf(source, { intensity: 100, policy: free, ...overrides });

  /** El resultado que informaría el motor, con los reportes correctos salvo lo que `report` pise. */
  function resultOf(
    edits: Record<number, Partial<Step>>,
    outsideScaleSteps: number[] = [],
  ): MutationBatch["candidates"][number] {
    const pattern = structuredClone(source);
    for (const [i, patch] of Object.entries(edits)) Object.assign(pattern.steps[Number(i)]!, patch);
    return {
      pattern,
      changedSteps: refDiff(source, pattern),
      exceptions: { outsideScaleSteps, densityDelta: refDensity(pattern, 4) - refDensity(source, 4) },
      warnings: [],
      algorithmVersion: "mutation-v1",
      seed: 42,
    };
  }

  it("acepta un candidato correcto", () => {
    const good = resultOf({ 2: { note: "G" } });
    expect(refProblems(open(), good)).toEqual([]);
    expect(assessCandidate(open(), good.pattern).valid).toBe(true);
  });

  it.each<[string, MutationRequest, Record<number, Partial<Step>>, number[]?]>([
    ["budget", open({ intensity: 25 }), { 2: { note: "G" }, 3: { gate: "on" } }],
    ["lock pitch@2", open({ locks: [{ index: 2, field: "pitch" }] }), { 2: { note: "G" } }],
    ["tie lock@1", open({ locks: [{ index: 1, field: "pitch" }] }), { 0: { note: "G" } }],
    ["stale or orphan tie@1", open(), { 0: { note: "G" } }],
    ["new tie with flags@3", open(), { 3: { gate: "tie", note: "D", accent: true } }],
    ["dirty rest@2", open(), { 2: { gate: "off" } }],
    ["hidden edit@3", open(), { 3: { note: "G" } }],
    ["rhythm mode@2", open({ mode: "rhythm" }), { 2: { note: "G" } }],
    ["melody mode@3", open({ mode: "melody" }), { 3: { gate: "on" } }],
    ["expression mode@2", open({ mode: "expression" }), { 2: { note: "G" } }],
    ["strict harmony", open({ policy: strict }), { 2: { note: "C#" } }, [2]],
    ["exact density", open({ policy: strict }), { 3: { gate: "on" } }],
    ["inactive tail", open(), { 9: { gate: "on" } }],
  ])("%s", (problem, req, edits, outside) => {
    const bad = resultOf(edits, outside);
    expect(refProblems(req, bad)).toContain(problem);
    expect(assessCandidate(req, bad.pattern).valid).toBe(false);
  });

  it.each<[string, Partial<MutationBatch["candidates"][number]>]>([
    ["changed-steps report", { changedSteps: [] }],
    ["density report", { exceptions: { outsideScaleSteps: [], densityDelta: 1 } }],
    ["outside-scale report", { exceptions: { outsideScaleSteps: [2], densityDelta: 0 } }],
  ])("%s", (problem, report) => {
    expect(refProblems(open(), { ...resultOf({ 2: { note: "G" } }), ...report })).toEqual([problem]);
  });
});

describe("reproducibilidad", () => {
  // Una de cada veinte entre las semillas con intensidad y presupuesto, hasta 32.
  const seeds = Array.from({ length: SEED_COUNT }, (_, seed) => seed)
    .filter((seed) => {
      const { request, lockSet } = describeFixture(seed);
      return lockSet !== "all-step" && refBudget(request) > 0;
    })
    .filter((_, i) => i % 20 === 0)
    .slice(0, 32);
  let withCandidates = 0;

  it.each(seeds)("semilla %i: mismo pedido y misma receta dan el mismo lote", (seed) => {
    const req = deepFreeze(propertyFixture(seed));
    const batch = generateCandidates(req);
    expect(generateCandidates(structuredClone(req))).toEqual(batch);
    expect(generateCandidates(batch.recipe)).toEqual(batch);
    withCandidates += Number(batch.candidates.length > 0);
  });

  it("compara 32 semillas, en su mayoría con candidatos", () => {
    console.info("creative-properties reproducibility", { seeds, withCandidates });
    expect(seeds).toHaveLength(32);
    expect(withCandidates).toBeGreaterThanOrEqual(24);
  });
});
