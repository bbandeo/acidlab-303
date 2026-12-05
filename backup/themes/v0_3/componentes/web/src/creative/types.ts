// Contratos de Creative Lab (A1). Dominio puro: sin UI, persistencia, reloj ni Math.random.

import type { Note, Pattern } from "../domain";
import type { ScaleId } from "../generator";

export type MutationMode = "rhythm" | "melody" | "expression" | "mixed";
export type LockField = "step" | "pitch" | "gate" | "accent" | "slide";
export type FieldLock = { index: number; field: LockField };
export type CreativePolicy = {
  harmony: { mode: "strict" | "bounded" | "free"; tonic: Note; scale: ScaleId; maxNewOutsideScale: number };
  density: { mode: "exact" | "bounded" | "free"; maxDelta: number };
};
export interface MutationRequest {
  source: Pattern;
  seed: number;
  intensity: number;
  mode: MutationMode;
  locks: FieldLock[];
  policy: CreativePolicy;
}
/** `warnings`: códigos estables (`NO_VIABLE_CANDIDATE`, `INSUFFICIENT_VARIANTS`, `ALL_LOCKED`); la UI los traduce. */
export interface MutationResult {
  pattern: Pattern;
  changedSteps: number[];
  exceptions: { outsideScaleSteps: number[]; densityDelta: number };
  warnings: string[];
  algorithmVersion: "mutation-v1";
  seed: number;
}
export type MutationRecipe = MutationRequest & { algorithmVersion: "mutation-v1" };
export interface MutationBatch {
  candidates: MutationResult[];
  warnings: string[];
  recipe: MutationRecipe;
}

/** Los límites van siempre, aunque el modo los ignore: strict/free en 0, experimental 2 ataques y ±1 paso. */
export function presetPolicy(preset: "strict" | "experimental" | "free", tonic: Note, scale: ScaleId): CreativePolicy {
  const [harmony, density, maxNewOutsideScale, maxDelta] = (
    {
      strict: ["strict", "exact", 0, 0],
      experimental: ["bounded", "bounded", 2, 1],
      free: ["free", "free", 0, 0],
    } as const
  )[preset];
  return {
    harmony: { mode: harmony, tonic, scale, maxNewOutsideScale },
    density: { mode: density, maxDelta },
  };
}
