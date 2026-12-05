// Validación de un candidato contra su origen. Dominio puro: compara los campos tal cual están y no repara nada.

import { clonePattern, parsePattern, type Note, type Octave, type Pattern, type Step } from "../domain";
import { scaleNotes } from "../generator";
import { canonicalPatternKey } from "./random";
import type { LockField, MutationMode, MutationRequest, MutationResult } from "./types";

export type AudiblePitch = { note: Note; octave: Octave } | null;

// El orden es el de la lista de salida de `assessCandidate`.
const VIOLATIONS = [
  "FORMAT",
  "STRUCTURE",
  "INACTIVE_TAIL",
  "LOCK",
  "TIE_LOCK",
  "BUDGET",
  "MODE",
  "HARMONY",
  "DENSITY",
  "TIE_SEMANTICS",
] as const;
export type Violation = (typeof VIOLATIONS)[number];

const STEP_FIELDS = ["note", "octave", "gate", "accent", "slide"] as const;
const LOCKED_FIELDS: Record<LockField, readonly (keyof Step)[]> = {
  step: STEP_FIELDS,
  pitch: ["note", "octave"],
  gate: ["gate"],
  accent: ["accent"],
  slide: ["slide"],
};

/** Clase de cambio de un paso. `hidden` (metadatos que no corresponde editar) no lo permite ningún modo. */
type Change = "gate" | "pitch" | "expression" | "tie-follow" | "hidden";
const ALLOWED: Record<MutationMode, readonly Change[]> = {
  rhythm: ["gate", "tie-follow"],
  melody: ["pitch", "tie-follow"],
  expression: ["expression"],
  mixed: ["gate", "pitch", "expression", "tie-follow"],
};

/**
 * Lo que suena en el paso `index` del loop. Un `tie` prolonga el último paso anterior que no es `tie`,
 * buscado en círculo dentro del largo: suena solo si ese paso es `on`.
 */
export function audiblePitch(pattern: Pattern, index: number): AudiblePitch {
  const { length, steps } = pattern;
  if (index < 0 || index >= length) return null;
  for (let back = 0; back < length; back++) {
    const s = steps[(index - back + length) % length]!;
    if (s.gate !== "tie") return s.gate === "on" ? { note: s.note, octave: s.octave } : null;
  }
  return null;
}

function samePitch(a: AudiblePitch, b: AudiblePitch): boolean {
  return a?.note === b?.note && a?.octave === b?.octave;
}

/** Índices, en orden, de los pasos almacenados (los 16) con algún campo distinto. */
export function diffSteps(source: Pattern, candidate: Pattern): number[] {
  return source.steps.flatMap((s, i) => (STEP_FIELDS.some((f) => s[f] !== candidate.steps[i]![f]) ? [i] : []));
}

/** Pasos `on` o `tie` dentro del largo. */
export function activeCountInLength(pattern: Pattern): number {
  return pattern.steps.slice(0, pattern.length).filter((s) => s.gate !== "off").length;
}

/** Máximo de posiciones que el pedido permite cambiar, reparaciones incluidas. */
export function mutationBudget(request: MutationRequest): number {
  return Math.floor((request.intensity * request.source.length) / 100);
}

/** Estricto: `parsePattern` completa campos y traduce bemoles, así que además nada puede diferir de lo leído. */
function isWellFormed(candidate: Pattern): boolean {
  try {
    const parsed = parsePattern(candidate);
    // Un hueco en la lista no lo recorre `map`.
    if (Object.keys(candidate.steps).length !== parsed.steps.length) return false;
    return canonicalPatternKey(candidate) === canonicalPatternKey(parsed);
  } catch {
    return false;
  }
}

/** Un paso que cambia de gate arrastra sus demás campos; si no, cada campo tocado necesita su permiso. */
function changeKinds(from: Step, to: Step, audibleChanged: boolean): Change[] {
  if (from.gate !== to.gate) return ["gate"];
  const pitch = from.note !== to.note || from.octave !== to.octave;
  const expression = from.accent !== to.accent || from.slide !== to.slide;
  if (to.gate === "on") {
    const kinds: Change[] = [];
    if (pitch) kinds.push("pitch");
    if (expression) kinds.push("expression");
    return kinds;
  }
  return to.gate === "tie" && !expression && audibleChanged ? ["tie-follow"] : ["hidden"];
}

/**
 * Un paso tocado queda en forma canónica y un `tie` no puede quedar huérfano ni desactualizado.
 * Lo heredado que el candidato no afecta se admite como está.
 */
function tieSemanticsHold(source: Pattern, candidate: Pattern, index: number, changed: boolean): boolean {
  const from = source.steps[index]!;
  const to = candidate.steps[index]!;
  if (to.gate === "on") return true;
  if (to.gate === "off") return !changed || (to.note === "C" && to.octave === 0 && !to.accent && !to.slide);

  const before = audiblePitch(source, index);
  const after = audiblePitch(candidate, index);
  const newTie = from.gate !== "tie";
  if (!newTie && !changed && samePitch(before, after)) return true;
  if (after === null || !samePitch(to, after)) return false;
  // Un `tie` que ya existía conserva sus flags heredados; no puede ganar otros.
  return newTie
    ? !to.accent && !to.slide
    : (to.accent === from.accent || !to.accent) && (to.slide === from.slide || !to.slide);
}

/** Todas las reglas se miden contra el origen del pedido, que se supone válido. No modifica nada. */
export function assessCandidate(
  request: MutationRequest,
  candidate: Pattern,
): { valid: boolean; violations: Violation[]; changedSteps: number[]; exceptions: MutationResult["exceptions"] } {
  if (!isWellFormed(candidate)) {
    return {
      valid: false,
      violations: ["FORMAT"],
      changedSteps: [],
      exceptions: { outsideScaleSteps: [], densityDelta: 0 },
    };
  }
  const { source, locks, mode, policy } = request;
  const found = new Set<Violation>();
  const flag = (violation: Violation, broken: boolean) => {
    if (broken) found.add(violation);
  };
  // El loop se evalúa siempre con el largo del origen, aunque el candidato traiga otro.
  const result = { ...clonePattern(candidate), length: source.length };
  const changedSteps = diffSteps(source, candidate);

  flag("STRUCTURE", candidate.length !== source.length || candidate.triplet !== source.triplet);
  flag("INACTIVE_TAIL", changedSteps.some((i) => i >= source.length));

  for (const { index, field } of locks) {
    const from = source.steps[index]!;
    const to = candidate.steps[index]!;
    flag("LOCK", LOCKED_FIELDS[field].some((f) => from[f] !== to[f]));
    if ((field === "pitch" || field === "step") && from.gate === "tie") {
      flag("TIE_LOCK", !samePitch(audiblePitch(source, index), audiblePitch(result, index)));
    }
  }

  flag("BUDGET", changedSteps.length > mutationBudget(request));

  const scale = scaleNotes(policy.harmony.tonic, policy.harmony.scale);
  const outsideScaleSteps: number[] = [];
  for (let i = 0; i < source.length; i++) {
    const from = source.steps[i]!;
    const to = result.steps[i]!;
    const changed = changedSteps.includes(i);
    if (changed) {
      const audibleChanged = !samePitch(audiblePitch(source, i), audiblePitch(result, i));
      flag("MODE", !changeKinds(from, to, audibleChanged).every((kind) => ALLOWED[mode].includes(kind)));
    }
    flag("TIE_SEMANTICS", !tieSemanticsHold(source, result, i, changed));
    // Cuenta el ataque nuevo o con otro pitch; el que ya estaba fuera de escala y no cambió, no.
    const newAttack = to.gate === "on" && (from.gate !== "on" || !samePitch(from, to));
    if (newAttack && !scale.includes(to.note)) outsideScaleSteps.push(i);
  }

  const densityDelta = activeCountInLength(result) - activeCountInLength(source);
  const { harmony, density } = policy;
  const maxOutside = harmony.mode === "strict" ? 0 : harmony.maxNewOutsideScale;
  flag("HARMONY", harmony.mode !== "free" && outsideScaleSteps.length > maxOutside);
  const maxDelta = density.mode === "exact" ? 0 : density.maxDelta;
  flag("DENSITY", density.mode !== "free" && Math.abs(densityDelta) > maxDelta);

  const violations = VIOLATIONS.filter((v) => found.has(v));
  return { valid: violations.length === 0, violations, changedSteps, exceptions: { outsideScaleSteps, densityDelta } };
}
