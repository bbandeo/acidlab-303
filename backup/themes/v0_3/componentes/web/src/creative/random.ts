// Versión del algoritmo, validación de la receta, claves canónicas y semillas derivadas.

import { NOTES, parsePattern, type Pattern } from "../domain";
import { rng, SCALES, type ScaleId } from "../generator";
import type { FieldLock, MutationRecipe, MutationRequest } from "./types";

const ALGORITHM_VERSION = "mutation-v1";
const MODES = ["rhythm", "melody", "expression", "mixed"] as const;
const LOCK_FIELDS = ["step", "pitch", "gate", "accent", "slide"] as const;
const HARMONY_MODES = ["strict", "bounded", "free"] as const;
const DENSITY_MODES = ["exact", "bounded", "free"] as const;
const SCALE_IDS = Object.keys(SCALES) as ScaleId[];
const MAX_SEED = 0xffffffff;

function fail(path: string, msg: string): never {
  throw new Error(`Pedido de mutación inválido, ${path}: ${msg}`);
}

/** Objeto sin campos extra. Un campo ausente lo rechaza después el validador de su valor. */
function record<K extends string>(path: string, v: unknown, keys: readonly K[]): Record<K, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) fail(path, "se esperaba un objeto");
  const extra = Object.keys(v).find((k) => !(keys as readonly string[]).includes(k));
  if (extra !== undefined) fail(path, `campo extra no permitido '${extra}'`);
  return v as Record<K, unknown>;
}

function int(path: string, v: unknown, max: number): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > max) {
    fail(path, `se esperaba un entero entre 0 y ${max}, no ${String(v)}`);
  }
  return v;
}

function oneOf<T extends string>(path: string, v: unknown, options: readonly T[]): T {
  if (!(options as readonly unknown[]).includes(v)) fail(path, `valor inválido ${String(v)}`);
  return v as T;
}

function source(v: unknown): Pattern {
  let p: Pattern;
  try {
    p = parsePattern(v);
  } catch (e) {
    return fail("source", (e as Error).message);
  }
  // parsePattern recorre con map, que saltea los huecos de una lista.
  if (Object.keys(p.steps).length !== p.steps.length) fail("source.steps", "faltan pasos");
  return p;
}

/** Sin duplicados y ordenados por paso y campo. */
function locks(v: unknown): FieldLock[] {
  if (!Array.isArray(v)) fail("locks", "se esperaba una lista");
  // Array.from convierte los huecos en `undefined`, que se rechaza.
  const parsed = Array.from(v, (item: unknown, i) => {
    const lock = record(`locks.${i}`, item, ["index", "field"]);
    return {
      index: int(`locks.${i}.index`, lock.index, 15),
      field: oneOf(`locks.${i}.field`, lock.field, LOCK_FIELDS),
    };
  });
  const rank = (l: FieldLock) => l.index * LOCK_FIELDS.length + LOCK_FIELDS.indexOf(l.field);
  return [...new Map(parsed.map((l) => [rank(l), l])).entries()].sort(([a], [b]) => a - b).map(([, l]) => l);
}

/**
 * Copia profunda del pedido, con claves en orden fijo y sin tocar ningún campo musical.
 * Acepta una receta guardada: `algorithmVersion` se admite solo si es la actual y se quita.
 */
export function validateRequest(input: unknown): MutationRequest {
  const r = record("pedido", input, [
    "source",
    "seed",
    "intensity",
    "mode",
    "locks",
    "policy",
    "algorithmVersion",
  ]);
  if (r.algorithmVersion !== undefined && r.algorithmVersion !== ALGORITHM_VERSION) {
    fail("algorithmVersion", `solo se admite ${ALGORITHM_VERSION}`);
  }
  const policy = record("policy", r.policy, ["harmony", "density"]);
  const harmony = record("policy.harmony", policy.harmony, ["mode", "tonic", "scale", "maxNewOutsideScale"]);
  const density = record("policy.density", policy.density, ["mode", "maxDelta"]);
  return {
    source: source(r.source),
    seed: int("seed", r.seed, MAX_SEED),
    intensity: int("intensity", r.intensity, 100),
    mode: oneOf("mode", r.mode, MODES),
    locks: locks(r.locks),
    policy: {
      harmony: {
        mode: oneOf("policy.harmony.mode", harmony.mode, HARMONY_MODES),
        tonic: oneOf("policy.harmony.tonic", harmony.tonic, NOTES),
        scale: oneOf("policy.harmony.scale", harmony.scale, SCALE_IDS),
        maxNewOutsideScale: int("policy.harmony.maxNewOutsideScale", harmony.maxNewOutsideScale, 16),
      },
      density: {
        mode: oneOf("policy.density.mode", density.mode, DENSITY_MODES),
        maxDelta: int("policy.density.maxDelta", density.maxDelta, 16),
      },
    },
  };
}

/** Los 16 pasos almacenados tal cual, campo por campo en orden fijo. */
export function canonicalPatternKey(pattern: Pattern): string {
  return JSON.stringify([
    pattern.length,
    pattern.triplet,
    pattern.steps.map((s) => [s.note, s.octave, s.accent, s.slide, s.gate]),
  ]);
}

export function makeRecipe(request: MutationRequest): MutationRecipe {
  return { ...validateRequest(request), algorithmVersion: ALGORITHM_VERSION };
}

/** Semilla hija: la salida número `candidateIndex * 32 + attemptIndex` (desde 0) del stream de `seed`. */
export function deriveSeed(seed: number, candidateIndex: number, attemptIndex: number): number {
  const r = rng(int("seed", seed, MAX_SEED));
  const position = int("candidateIndex", candidateIndex, 3) * 32 + int("attemptIndex", attemptIndex, 31);
  for (let i = 0; i < position; i++) r();
  return Math.floor(r() * 0x100000000) >>> 0;
}
