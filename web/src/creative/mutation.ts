// Motor `mutation-v1`: búsqueda acotada y reproducible. Cambiar el consumo de aleatoriedad o el orden de
// las operaciones cambia los resultados de una receta guardada.

import { clonePattern, type Pattern } from "../domain";
import { rng } from "../generator";
import { assessCandidate, diffSteps, mutationBudget } from "./constraints";
import { applyEdit, isLocked, listOperations, pick } from "./operators";
import { canonicalPatternKey, deriveSeed, makeRecipe, validateRequest } from "./random";
import type { LockField, MutationBatch, MutationMode, MutationRequest, MutationResult } from "./types";

const CANDIDATES = 4;
const ATTEMPTS = 32;
const PROPOSALS = 32;

const MODE_FIELDS: Record<MutationMode, readonly LockField[]> = {
  rhythm: ["gate"],
  melody: ["pitch"],
  expression: ["accent", "slide"],
  mixed: ["pitch", "gate", "accent", "slide"],
};

/** Ningún paso dentro del largo tiene libre un campo que el modo pueda editar. */
function allLocked(request: MutationRequest): boolean {
  return Array.from({ length: request.source.length }, (_, i) => i).every((i) =>
    MODE_FIELDS[request.mode].every((field) => isLocked(request, i, field)),
  );
}

/**
 * Una propuesta atómica sobre `current` (válido para el pedido, ya pasado por `validateRequest`).
 * Prefiere las posiciones todavía sin cambiar. Devuelve `null` si no hay operaciones o si la propuesta,
 * ya reparada, no cambia nada, viola una regla contra el origen o deja menos posiciones cambiadas.
 */
export function proposeMutation(request: MutationRequest, current: Pattern, random: () => number): Pattern | null {
  const operations = listOperations(request, current);
  if (operations.length === 0) return null;
  const changed = diffSteps(request.source, current);
  const untouched = operations.filter((o) => !changed.includes(o.index));
  const { choices } = pick(random, untouched.length ? untouched : operations);
  const proposal = applyEdit(request.source, current, pick(random, choices), random);
  if (!proposal || canonicalPatternKey(proposal) === canonicalPatternKey(current)) return null;
  const assessed = assessCandidate(request, proposal);
  return assessed.valid && assessed.changedSteps.length >= changed.length ? proposal : null;
}

/** Hasta 32 propuestas con la semilla del pedido. Sin cambios posibles devuelve el origen y un aviso. */
export function mutatePattern(request: MutationRequest): MutationResult {
  const valid = validateRequest(request);
  const random = rng(valid.seed);
  const budget = mutationBudget(valid);
  let pattern = clonePattern(valid.source);
  for (let i = 0; i < PROPOSALS; i++) {
    if (diffSteps(valid.source, pattern).length >= budget) break;
    if (listOperations(valid, pattern).length === 0) break;
    pattern = proposeMutation(valid, pattern, random) ?? pattern;
  }
  const { changedSteps, exceptions } = assessCandidate(valid, pattern);
  const warnings: string[] = [];
  if (valid.intensity > 0 && changedSteps.length === 0) {
    if (allLocked(valid)) warnings.push("ALL_LOCKED");
    warnings.push("NO_VIABLE_CANDIDATE");
  }
  return { pattern, changedSteps, exceptions, warnings, algorithmVersion: "mutation-v1", seed: valid.seed };
}

/**
 * Hasta cuatro candidatos distintos entre sí y del origen, con hasta 32 semillas derivadas cada uno.
 * Intensidad cero devuelve solo la identidad. Avisos, en este orden: `ALL_LOCKED`, `NO_VIABLE_CANDIDATE`,
 * `INSUFFICIENT_VARIANTS`.
 */
export function generateCandidates(request: MutationRequest): MutationBatch {
  const recipe = makeRecipe(request);
  if (recipe.intensity === 0) return { candidates: [mutatePattern(recipe)], warnings: [], recipe };

  const locked = allLocked(recipe);
  const slots = locked || mutationBudget(recipe) === 0 ? 0 : CANDIDATES;
  const seen = new Set([canonicalPatternKey(recipe.source)]);
  const candidates: MutationResult[] = [];
  for (let slot = 0; slot < slots; slot++) {
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const result = mutatePattern({ ...recipe, seed: deriveSeed(recipe.seed, slot, attempt) });
      const key = canonicalPatternKey(result.pattern);
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push(result);
      break;
    }
  }
  const warnings: string[] = [];
  if (locked) warnings.push("ALL_LOCKED");
  if (candidates.length === 0) warnings.push("NO_VIABLE_CANDIDATE");
  if (candidates.length < CANDIDATES) warnings.push("INSUFFICIENT_VARIANTS");
  return { candidates, warnings, recipe };
}
