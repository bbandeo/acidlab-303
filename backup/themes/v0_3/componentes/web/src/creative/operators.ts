// Operadores de mutación y reparación local. Dominio puro: la validez la decide `assessCandidate`.

import { clonePattern, NOTES, OCTAVES, type Pattern, type Step } from "../domain";
import { scaleNotes } from "../generator";
import { audiblePitch, type AudiblePitch } from "./constraints";
import type { LockField, MutationMode, MutationRequest } from "./types";

type Rand = () => number;
type Operator = "pitch" | "octave" | "gate" | "gateSwap" | "accent" | "slide";
/** Edita `draft` en el lugar. */
type Edit = (draft: Pattern, random: Rand) => void;
export interface Operation {
  index: number;
  operator: Operator;
  choices: Edit[];
}

const MODE_OPERATORS: Record<MutationMode, readonly Operator[]> = {
  rhythm: ["gate", "gateSwap"],
  melody: ["pitch", "octave"],
  expression: ["accent", "slide"],
  mixed: ["pitch", "octave", "gate", "gateSwap", "accent", "slide"],
};

export const pick = <T>(random: Rand, xs: readonly T[]): T => xs[Math.floor(random() * xs.length)]!;

export function isLocked(request: MutationRequest, index: number, field: LockField): boolean {
  return request.locks.some((l) => l.index === index && (l.field === field || l.field === "step"));
}

const silence = (): Step => ({ note: "C", octave: 0, accent: false, slide: false, gate: "off" });

const samePitch = (a: AudiblePitch, b: AudiblePitch) => a?.note === b?.note && a?.octave === b?.octave;

/**
 * Operaciones elegibles sobre `current`, en orden estable: índice ascendente y, dentro de cada uno,
 * pitch, octave, gate, gateSwap, accent, slide. Nunca incluye el tail ni un campo bloqueado.
 */
export function listOperations(request: MutationRequest, current: Pattern): Operation[] {
  const { harmony } = request.policy;
  const scale = scaleNotes(harmony.tonic, harmony.scale);
  const pool = harmony.mode === "strict" ? scale : NOTES;
  const allowed = MODE_OPERATORS[request.mode];
  const indices = Array.from({ length: current.length }, (_, i) => i);
  const free = (i: number, field: LockField) => !isLocked(request, i, field);

  const turnOff: (i: number) => Edit = (i) => (draft) => {
    draft.steps[i] = silence();
  };
  // Un ataque nuevo toma nota de la política armónica y nace sin accent ni slide; lo bloqueado se conserva.
  const turnOn: (i: number) => Edit = (i) => (draft, random) => {
    const step = draft.steps[i]!;
    step.gate = "on";
    if (free(i, "pitch")) {
      step.note = pick(random, pool);
      step.octave = pick(random, OCTAVES);
    }
    if (free(i, "accent")) step.accent = false;
    if (free(i, "slide")) step.slide = false;
  };
  // La nota y los flags del `tie` los escribe la reparación.
  const turnTie: (i: number) => Edit = (i) => (draft) => {
    draft.steps[i]!.gate = "tie";
  };
  const canTie = (i: number) => {
    const probe = clonePattern(current);
    probe.steps[i]!.gate = "tie";
    return audiblePitch(probe, i) !== null;
  };

  return indices.flatMap((index) => {
    const step = current.steps[index]!;
    const on = step.gate === "on";
    const set =
      (patch: Partial<Step>): Edit =>
      (draft) => {
        Object.assign(draft.steps[index]!, patch);
      };
    const choices: Record<Operator, () => Edit[]> = {
      pitch: () =>
        on && free(index, "pitch") ? pool.filter((n) => n !== step.note).map((note) => set({ note })) : [],
      // En strict, cambiar la octava de una nota fuera de escala contaría como ataque nuevo fuera de escala.
      octave: () =>
        on && free(index, "pitch") && pool.includes(step.note)
          ? OCTAVES.filter((o) => o !== step.octave).map((octave) => set({ octave }))
          : [],
      gate: () => {
        if (!free(index, "gate")) return [];
        const edits: Edit[] = [];
        if (!on) edits.push(turnOn(index));
        if (step.gate !== "off") edits.push(turnOff(index));
        if (step.gate !== "tie" && canTie(index)) edits.push(turnTie(index));
        return edits;
      },
      gateSwap: () => {
        if (step.gate === "off" || !free(index, "gate")) return [];
        return indices
          .filter((to) => current.steps[to]!.gate === "off" && free(to, "gate"))
          .map((to) => (draft: Pattern, random: Rand) => {
            turnOff(index)(draft, random);
            turnOn(to)(draft, random);
          });
      },
      accent: () => (on && free(index, "accent") ? [set({ accent: !step.accent })] : []),
      slide: () => (on && free(index, "slide") ? [set({ slide: !step.slide })] : []),
    };
    return allowed
      .map((operator) => ({ index, operator, choices: choices[operator]() }))
      .filter((operation) => operation.choices.length > 0);
  });
}

/**
 * Resuelve en `draft` los `tie` que la edición creó o cuyo pitch audible cambió. No toca los demás pasos
 * ni el tail. Devuelve `false` si un `tie` nuevo no tiene qué prolongar.
 */
function repair(source: Pattern, current: Pattern, draft: Pattern): boolean {
  const edited = clonePattern(draft);
  for (let i = 0; i < draft.length; i++) {
    const step = draft.steps[i]!;
    if (step.gate !== "tie") continue;
    const isNew = current.steps[i]!.gate !== "tie";
    const audible = audiblePitch(edited, i);
    if (!isNew && samePitch(audiblePitch(current, i), audible)) continue;
    const original = source.steps[i]!;
    if (audible === null) {
      if (isNew) return false;
      draft.steps[i] = silence();
    } else if (original.gate === "tie" && samePitch(audiblePitch(source, i), audible)) {
      draft.steps[i] = { ...original };
    } else {
      Object.assign(step, audible);
      if (isNew) {
        // Un `tie` del origen que vuelve recupera sus flags heredados; uno nuevo no lleva ninguno.
        step.accent = original.gate === "tie" && original.accent;
        step.slide = original.gate === "tie" && original.slide;
      }
    }
  }
  // Un silencio del origen que vuelve a serlo recupera sus metadatos ocultos.
  for (let i = 0; i < draft.length; i++) {
    const original = source.steps[i]!;
    if (original.gate === "off" && draft.steps[i]!.gate === "off") draft.steps[i] = { ...original };
  }
  return true;
}

/** Copia de `current` con la edición y sus reparaciones aplicadas como una sola propuesta. */
export function applyEdit(source: Pattern, current: Pattern, edit: Edit, random: Rand): Pattern | null {
  const draft = clonePattern(current);
  edit(draft, random);
  return repair(source, current, draft) ? draft : null;
}
