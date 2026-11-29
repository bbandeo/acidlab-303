// Sesión de exploración de MUTATE y aplicación atómica. Puro: no guarda nada ni escribe el proyecto recibido.

import { assessCandidate } from "../creative/constraints";
import { generateCandidates } from "../creative/mutation";
import { canonicalPatternKey, makeRecipe, validateRequest } from "../creative/random";
import { presetPolicy, type CreativePolicy, type LockField, type MutationBatch, type MutationRequest } from "../creative/types";
import { cloneBank, clonePattern, type Pattern, type PatternKey } from "../domain";
import type { Project } from "../project";

export type MutationConfig = Omit<MutationRequest, "source">;
export interface MutationSession {
  sessionId: string;
  sourceKey: PatternKey;
  source: Pattern;
  config: MutationConfig;
  batch: MutationBatch | null;
  selected: number | null; // null = original
  generation: number;
}
/** Lo que se confirmó: `applyMutation` solo escribe si todo sigue igual. */
export type ApplyTicket = {
  sessionId: string;
  generation: number;
  sourceKey: PatternKey;
  sourceKeyText: string;
  candidateKeyText: string;
  destination: PatternKey;
  destinationKeyText: string;
  candidateIndex: number;
};

export function openMutation(project: Project, sessionId: string, sourceKey: PatternKey): MutationSession {
  const { seed, tonic, scale } = project.generator;
  return {
    sessionId,
    sourceKey,
    source: clonePattern(project.bank.patterns[sourceKey]),
    config: { seed, intensity: 25, mode: "mixed", locks: [], policy: presetPolicy("strict", tonic, scale) },
    batch: null,
    selected: null,
    generation: 0,
  };
}

/** Valida y copia la configuración; los candidatos anteriores dejan de valer. */
export function configureMutation(s: MutationSession, config: MutationConfig): MutationSession {
  const { seed, intensity, mode, locks, policy } = validateRequest({ ...config, source: s.source });
  return {
    ...s,
    config: { seed, intensity, mode, locks, policy },
    batch: null,
    selected: null,
    generation: s.generation + 1,
  };
}

export function generateMutation(s: MutationSession): MutationSession {
  const batch = generateCandidates({ ...s.config, source: s.source });
  return { ...s, batch, selected: null, generation: s.generation + 1 };
}

/** No valida el índice: uno inválido no produce ticket. */
export function selectCandidate(s: MutationSession, index: number | null): MutationSession {
  return { ...s, selected: index };
}

/** Solo sesión y patrón de origen: tempo y timbre pueden cambiar. */
export function isCurrentSource(s: MutationSession, project: Project, sessionId: string): boolean {
  return (
    s.sessionId === sessionId &&
    canonicalPatternKey(project.bank.patterns[s.sourceKey]) === canonicalPatternKey(s.source)
  );
}

/** `null` si el candidato elegido no es vigente y válido, o si aplicarlo no cambiaría nada. */
export function prepareApply(
  s: MutationSession,
  project: Project,
  sessionId: string,
  destination: PatternKey,
): ApplyTicket | null {
  const { batch, selected } = s;
  if (!isCurrentSource(s, project, sessionId) || !batch || selected === null) return null;
  const candidate = batch.candidates[selected];
  if (!candidate) return null;
  const request = makeRecipe({ ...s.config, source: s.source });
  // El lote tiene que ser el del pedido vigente; ambas recetas tienen las claves en orden fijo.
  if (JSON.stringify(batch.recipe) !== JSON.stringify(request)) return null;
  const { valid, changedSteps } = assessCandidate(request, candidate.pattern);
  if (!valid || changedSteps.length === 0) return null;
  const candidateKeyText = canonicalPatternKey(candidate.pattern);
  const destinationKeyText = canonicalPatternKey(project.bank.patterns[destination]);
  if (candidateKeyText === destinationKeyText) return null;
  return {
    sessionId,
    generation: s.generation,
    sourceKey: s.sourceKey,
    sourceKeyText: canonicalPatternKey(s.source),
    candidateKeyText,
    destination,
    destinationKeyText,
    candidateIndex: selected,
  };
}

export interface MutationPanelState {
  canApply: boolean;
  candidateCount: number;
  changedSteps: number[];
  outsideScaleSteps: number[];
  densityDelta: number;
  /** Códigos estables del lote y del candidato elegido, sin repetir; la UI los traduce. */
  warnings: string[];
}

/** Lo que muestra el panel. Aplicar igual vuelve a validar destino e identidad con `prepareApply`. */
export function mutationPanelState(s: MutationSession, currentSourceValid: boolean): MutationPanelState {
  const result = s.selected === null ? undefined : s.batch?.candidates[s.selected];
  const changedSteps = result ? [...result.changedSteps] : [];
  return {
    canApply: currentSourceValid && !!result && changedSteps.length > 0,
    candidateCount: s.batch?.candidates.length ?? 0,
    changedSteps,
    outsideScaleSteps: result ? [...result.exceptions.outsideScaleSteps] : [],
    densityDelta: result?.exceptions.densityDelta ?? 0,
    warnings: [...new Set([...s.batch?.warnings ?? [], ...result?.warnings ?? []])],
  };
}

/** Id de audición inmutable: `sesión:generación:índice`, con `A` para el original. */
export function auditionId(s: MutationSession, index: number | null): string {
  return `${s.sessionId}:${s.generation}:${index ?? "A"}`;
}

/**
 * Agrega o saca un bloqueo. El de paso completo no borra los de campo del mismo paso: al sacarlo,
 * vuelven a valer los que estaban, sin devolver permisos que el usuario había quitado.
 */
export function toggleLock(config: MutationConfig, index: number, field: LockField): MutationConfig {
  const has = config.locks.some((l) => l.index === index && l.field === field);
  const locks = has
    ? config.locks.filter((l) => l.index !== index || l.field !== field)
    : [...config.locks, { index, field }];
  return { ...config, locks: locks.map((l) => ({ ...l })) };
}

/** Otro origen es otra sesión: conserva la configuración salvo los bloqueos; el destino pasa al origen. */
export function changeSource(
  project: Project,
  previous: MutationSession,
  sessionId: string,
  sourceKey: PatternKey,
): { session: MutationSession; destination: PatternKey } {
  const session = configureMutation(openMutation(project, sessionId, sourceKey), { ...previous.config, locks: [] });
  return { session, destination: sourceKey };
}

/** Entero uint32 escrito solo con dígitos; cualquier otra cosa es `null`. */
export function parseSeed(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,10}$/.test(trimmed)) return null;
  const seed = Number(trimmed);
  return seed <= 0xffffffff ? seed : null;
}

export const nextSeed = (seed: number) => (seed + 1) >>> 0;

const PRESETS = ["strict", "experimental", "free"] as const;
export type Preset = (typeof PRESETS)[number];

/** Preset que coincide exactamente con la política (límites incluidos), o `null` si se tocó algo. */
export function presetOf(policy: CreativePolicy): Preset | null {
  const { harmony, density } = policy;
  return PRESETS.find((p) => {
    const preset = presetPolicy(p, harmony.tonic, harmony.scale);
    return preset.harmony.mode === harmony.mode && preset.harmony.maxNewOutsideScale === harmony.maxNewOutsideScale &&
      preset.density.mode === density.mode && preset.density.maxDelta === density.maxDelta;
  }) ?? null;
}

/** Proyecto nuevo con solo el destino reemplazado, o `null` si el ticket quedó obsoleto. */
export function applyMutation(
  s: MutationSession,
  ticket: ApplyTicket,
  project: Project,
  sessionId: string,
): Project | null {
  const current = prepareApply(s, project, sessionId, ticket.destination);
  if (!current || (Object.keys(current) as (keyof ApplyTicket)[]).some((k) => current[k] !== ticket[k])) return null;
  const bank = cloneBank(project.bank);
  bank.patterns[ticket.destination] = clonePattern(s.batch!.candidates[current.candidateIndex]!.pattern);
  return { ...project, bank };
}
