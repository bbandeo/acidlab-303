import { describe, expect, it } from "vitest";
import { canonicalPatternKey, deriveSeed, makeRecipe, validateRequest } from "../src/creative/random";
import { presetPolicy } from "../src/creative/types";
import { clonePattern, emptyPattern, type Pattern } from "../src/domain";
import { requestOf } from "./creative-fixtures";

const source = emptyPattern();
const request = requestOf(source);
const { policy } = request;

function deepFreeze<T>(v: T): T {
  if (typeof v === "object" && v !== null) Object.values(v).forEach(deepFreeze);
  return Object.freeze(v);
}

/** Mismo valor con las claves insertadas en orden inverso (los arrays conservan el suyo). */
function reversedKeys<T>(v: T): T {
  if (Array.isArray(v)) return v.map(reversedKeys) as T;
  if (typeof v !== "object" || v === null) return v;
  return Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reversedKeys(x)])) as T;
}

function without(obj: object, key: string): object {
  return Object.fromEntries(Object.entries(obj).filter(([k]) => k !== key));
}

describe("presetPolicy", () => {
  it("define strict, experimental y free", () => {
    expect(presetPolicy("strict", "C", "menor-natural")).toEqual({
      harmony: { mode: "strict", tonic: "C", scale: "menor-natural", maxNewOutsideScale: 0 },
      density: { mode: "exact", maxDelta: 0 },
    });
    expect(presetPolicy("experimental", "C", "menor-natural")).toEqual({
      harmony: { mode: "bounded", tonic: "C", scale: "menor-natural", maxNewOutsideScale: 2 },
      density: { mode: "bounded", maxDelta: 1 },
    });
    expect(presetPolicy("free", "D#", "frigio")).toEqual({
      harmony: { mode: "free", tonic: "D#", scale: "frigio", maxNewOutsideScale: 0 },
      density: { mode: "free", maxDelta: 0 },
    });
  });
});

describe("validateRequest", () => {
  it("devuelve una copia profunda con los mismos valores", () => {
    const out = validateRequest(request);
    expect(out).toEqual(request);
    expect(out.source).not.toBe(source);
    expect(out.source.steps[0]).not.toBe(source.steps[0]);
    expect(out.locks).not.toBe(request.locks);
    expect(out.policy.harmony).not.toBe(policy.harmony);
    expect(out.policy.density).not.toBe(policy.density);
  });

  it("no normaliza campos musicales (tie y silencio no canónicos)", () => {
    const p: Pattern = { ...emptyPattern(), length: 7, triplet: true };
    p.steps[0] = { note: "F#", octave: 1, accent: true, slide: true, gate: "off" };
    p.steps[1] = { note: "B", octave: -1, accent: true, slide: true, gate: "tie" };
    p.steps[15] = { note: "G", octave: 1, accent: true, slide: false, gate: "on" };
    expect(validateRequest(requestOf(p)).source).toEqual(p);
  });

  it("acepta entrada congelada sin tocarla y devuelve algo mutable", () => {
    const frozen = deepFreeze(requestOf(emptyPattern(), { locks: [{ index: 3, field: "gate" }] }));
    const out = validateRequest(frozen);
    expect(out).toEqual(frozen);
    out.source.steps[0]!.accent = true;
    out.locks[0]!.index = 4;
    out.policy.density.maxDelta = 3;
    expect(frozen.locks[0]!.index).toBe(3);
  });

  it("ordena y deduplica locks, sin depender del orden de claves", () => {
    const a = validateRequest({
      ...request,
      locks: [
        { index: 5, field: "slide" },
        { index: 0, field: "gate" },
        { index: 5, field: "step" },
        { index: 0, field: "gate" },
        { index: 0, field: "pitch" },
      ],
    });
    expect(a.locks).toEqual([
      { index: 0, field: "pitch" },
      { index: 0, field: "gate" },
      { index: 5, field: "step" },
      { index: 5, field: "slide" },
    ]);
    const b = validateRequest(reversedKeys({ ...request, locks: [...a.locks].reverse() }));
    expect(b).toEqual(a);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });

  it("acepta los extremos válidos", () => {
    expect(validateRequest({ ...request, seed: 0 }).seed).toBe(0);
    expect(validateRequest({ ...request, seed: 0xffffffff }).seed).toBe(0xffffffff);
    for (const intensity of [0, 100]) expect(validateRequest({ ...request, intensity }).intensity).toBe(intensity);
    expect(validateRequest({ ...request, locks: [{ index: 15, field: "step" }] }).locks).toHaveLength(1);
    const wide = { harmony: { ...policy.harmony, maxNewOutsideScale: 16 }, density: { mode: "free", maxDelta: 16 } };
    expect(validateRequest({ ...request, policy: wide }).policy).toEqual(wide);
  });

  it("quita algorithmVersion solo si es mutation-v1", () => {
    expect(validateRequest({ ...request, algorithmVersion: "mutation-v1" })).toStrictEqual(validateRequest(request));
    expect(() => validateRequest({ ...request, algorithmVersion: "mutation-v2" })).toThrow(/algorithmVersion/);
  });

  const harmony = (o: object) => ({ policy: { ...policy, harmony: { ...policy.harmony, ...o } } });
  const density = (o: object) => ({ policy: { ...policy, density: { ...policy.density, ...o } } });
  const lock = (o: unknown) => ({ locks: [o] });
  const src = (o: object) => ({ source: { ...source, ...o } });
  const bad: [string, object, RegExp][] = [
    ["seed negativa", { seed: -1 }, /seed/],
    ["seed fuera de uint32", { seed: 0x100000000 }, /seed/],
    ["seed fraccionaria", { seed: 1.5 }, /seed/],
    ["seed texto", { seed: "42" }, /seed/],
    ["intensidad NaN", { intensity: NaN }, /intensity/],
    ["intensidad infinita", { intensity: Infinity }, /intensity/],
    ["intensidad 101", { intensity: 101 }, /intensity/],
    ["intensidad negativa", { intensity: -1 }, /intensity/],
    ["intensidad fraccionaria", { intensity: 2.5 }, /intensity/],
    ["modo desconocido", { mode: "timbre" }, /mode/],
    ["locks no es lista", { locks: {} }, /locks/],
    ["locks con hueco", { locks: new Array(1) }, /locks/],
    ["lock índice 16", lock({ index: 16, field: "pitch" }), /index/],
    ["lock índice negativo", lock({ index: -1, field: "pitch" }), /index/],
    ["lock índice fraccionario", lock({ index: 0.5, field: "pitch" }), /index/],
    ["lock campo desconocido", lock({ index: 0, field: "note" }), /field/],
    ["lock con campo extra", lock({ index: 0, field: "gate", x: 1 }), /x/],
    ["escala desconocida", harmony({ scale: "locrio" }), /scale/],
    ["escala heredada del prototipo", harmony({ scale: "toString" }), /scale/],
    ["tónica desconocida", harmony({ tonic: "H" }), /tonic/],
    ["modo armónico desconocido", harmony({ mode: "exact" }), /harmony\.mode/],
    ["límite armónico negativo", harmony({ maxNewOutsideScale: -1 }), /maxNewOutsideScale/],
    ["límite armónico ausente", harmony({ maxNewOutsideScale: undefined }), /maxNewOutsideScale/],
    ["modo de densidad desconocido", density({ mode: "strict" }), /density\.mode/],
    ["límite de densidad 17", density({ mode: "bounded", maxDelta: 17 }), /maxDelta/],
    ["límite de densidad fraccionario", density({ maxDelta: 0.5 }), /maxDelta/],
    ["límite de densidad ausente", density({ maxDelta: undefined }), /maxDelta/],
    ["campo extra en política", { policy: { ...policy, preset: "strict" } }, /preset/],
    ["campo extra en el pedido", { bpm: 120 }, /bpm/],
    ["source ausente", { source: undefined }, /source/],
    ["paso malformado", src({ steps: [{ note: "H" }, ...source.steps.slice(1)] }), /source.*note/s],
    ["15 pasos", src({ steps: source.steps.slice(1) }), /source.*16/s],
    ["pasos con huecos", src({ steps: new Array(16) }), /source/],
    ["length 0", src({ length: 0 }), /source.*length/s],
    ["length 17", src({ length: 17 }), /source.*length/s],
    ["length fraccionario", src({ length: 7.5 }), /source.*length/s],
  ];

  it.each(bad)("rechaza %s", (_, patch, message) => {
    expect(() => validateRequest({ ...request, ...patch })).toThrow(message);
  });

  it("rechaza lo que no es un objeto y cada campo requerido ausente", () => {
    for (const input of [null, undefined, 1, "x", []]) expect(() => validateRequest(input)).toThrow(Error);
    for (const key of Object.keys(request)) {
      expect(() => validateRequest(without(request, key))).toThrow(new RegExp(key));
    }
  });
});

describe("receta y semillas", () => {
  it("makeRecipe versiona y copia, y se puede volver a validar", () => {
    const recipe = makeRecipe(request);
    expect(recipe.algorithmVersion).toBe("mutation-v1");
    expect(recipe.source).not.toBe(request.source);
    expect(validateRequest(JSON.parse(JSON.stringify(recipe)))).toEqual(validateRequest(request));
    expect(() => makeRecipe({ ...request, seed: -1 })).toThrow();
  });

  it("deriveSeed es determinista y toma la posición candidato*32 + intento del stream", () => {
    expect(deriveSeed(42, 0, 0)).toBe(deriveSeed(42, 0, 0));
    expect(new Set(Array.from({ length: 32 }, (_, i) => deriveSeed(42, 0, i))).size).toBe(32);
    // Calculados llamando a rng() directamente en el código base.
    expect(deriveSeed(42, 0, 0)).toBe(2581720956);
    expect(deriveSeed(42, 3, 31)).toBe(2101280302);
    expect(deriveSeed(0xffffffff, 1, 5)).toBe(2605211866);
  });

  it.each([
    [-1, 0, 0],
    [0x100000000, 0, 0],
    [42, -1, 0],
    [42, 4, 0],
    [42, 0, -1],
    [42, 0, 32],
    [42, 0.5, 0],
    [42, 0, NaN],
  ])("deriveSeed rechaza (%s, %s, %s)", (seed, candidate, attempt) => {
    expect(() => deriveSeed(seed, candidate, attempt)).toThrow();
  });
});

describe("canonicalPatternKey", () => {
  it("no depende de la identidad ni del orden de claves", () => {
    expect(canonicalPatternKey(source)).toBe(canonicalPatternKey(clonePattern(source)));
    expect(canonicalPatternKey(reversedKeys(source))).toBe(canonicalPatternKey(source));
  });

  it("distingue cada campo almacenado, incluso fuera del largo", () => {
    const base: Pattern = { ...emptyPattern(), length: 7 };
    const edits: ((p: Pattern) => void)[] = [
      (p) => (p.length = 8),
      (p) => (p.triplet = true),
      (p) => (p.steps[15]!.note = "D"),
      (p) => (p.steps[15]!.octave = 1),
      (p) => (p.steps[15]!.accent = true),
      (p) => (p.steps[15]!.slide = true),
      (p) => (p.steps[15]!.gate = "tie"),
    ];
    const keys = edits.map((edit) => {
      const p = clonePattern(base);
      edit(p);
      return canonicalPatternKey(p);
    });
    expect(new Set([canonicalPatternKey(base), ...keys]).size).toBe(edits.length + 1);
  });
});
