import { describe, expect, it, vi } from "vitest";
import { presetPolicy } from "../src/creative/types";
import {
  auditionId,
  auditionTarget,
  confirmationKey,
  projectRevision,
  changeSource,
  configureMutation,
  generateMutation,
  isCurrentSource,
  mutationPanelState,
  nextSeed,
  openMutation,
  parseSeed,
  prepareApply,
  presetOf,
  selectCandidate,
  toggleLock,
  type MutationSession,
  applyBlockReason,
  lockPadState,
  signedDelta,
  variantStatus,
  warningText,
} from "../src/creative-ui/session";
import { cloneBank, type PatternKey } from "../src/domain";
import { SCALES, type ScaleId } from "../src/generator";
import { backFrom, consumeMutationExit, enterScreen, needsMutationExitConfirmation, replaceSection, type Navigation } from "../src/panel/navigation";
import { commitHistory, createHistory, createProject, moveHistory, projectText, type Project } from "../src/project";

function explore(project = createProject()) {
  const open = openMutation(project, "session-1", "A");
  const generated = generateMutation(open);
  const chosen = selectCandidate(generated, 0);
  return { project, open, generated, chosen };
}

function edited(project: Project, key: PatternKey, index = 0): Project {
  const bank = cloneBank(project.bank);
  const step = bank.patterns[key].steps[index]!;
  step.accent = !step.accent;
  return { ...project, bank };
}

/** Primer candidato, entre semillas fijas, que usa a la vez excepción armónica y de densidad. */
function withExceptions(project: Project): MutationSession {
  const open = openMutation(project, "session-1", "A");
  const policy = presetPolicy("experimental", project.generator.tonic, project.generator.scale);
  for (let seed = 1; seed <= 300; seed++) {
    const s = generateMutation(configureMutation(open, { ...open.config, seed, intensity: 50, policy }));
    const index = s.batch!.candidates.findIndex(
      (c) => c.exceptions.outsideScaleSteps.length > 0 && c.exceptions.densityDelta !== 0,
    );
    if (index >= 0) return selectCandidate(s, index);
  }
  throw new Error("ninguna semilla produjo excepciones");
}

describe("mutationPanelState", () => {
  it("sin lote no hay candidatos ni nada para aplicar", () => {
    const { open } = explore();
    expect(mutationPanelState(open, true).canApply).toBe(false);
    expect(mutationPanelState(open, true)).toEqual({
      canApply: false,
      candidateCount: 0,
      changedSteps: [],
      outsideScaleSteps: [],
      densityDelta: 0,
      warnings: [],
    });
  });

  it("un candidato vigente con cambios se puede aplicar y muestra su resultado", () => {
    const { chosen } = explore();
    expect(mutationPanelState(chosen, true).canApply).toBe(true);
    expect(mutationPanelState(chosen, true).changedSteps).toEqual(chosen.batch!.candidates[0]!.changedSteps);
    expect(mutationPanelState(chosen, true).outsideScaleSteps).toEqual(chosen.batch!.candidates[0]!.exceptions.outsideScaleSteps);
    expect(mutationPanelState(chosen, true).densityDelta).toBe(chosen.batch!.candidates[0]!.exceptions.densityDelta);
    expect(mutationPanelState(chosen, true).candidateCount).toBe(chosen.batch!.candidates.length);
    expect(mutationPanelState(chosen, true).changedSteps.length).toBeGreaterThan(0);
  });

  it("origen obsoleto, original elegido o índice inválido no se aplican", () => {
    const { chosen, generated } = explore();
    expect(mutationPanelState(chosen, false).canApply).toBe(false);
    expect(mutationPanelState(selectCandidate(chosen, null), true).canApply).toBe(false);
    expect(mutationPanelState(selectCandidate(chosen, null), true)).toMatchObject({ changedSteps: [], densityDelta: 0 });
    expect(mutationPanelState(generated, true).canApply).toBe(false);
    expect(mutationPanelState(selectCandidate(chosen, 9), true)).toMatchObject({ canApply: false, changedSteps: [] });
    // Obsoleto sigue mostrando lo elegido, pero no deja aplicarlo.
    expect(mutationPanelState(chosen, false).changedSteps).toEqual(chosen.batch!.candidates[0]!.changedSteps);
  });

  it("intensidad cero muestra la identidad sin permitir aplicarla", () => {
    const { open } = explore();
    const zero = selectCandidate(generateMutation(configureMutation(open, { ...open.config, intensity: 0 })), 0);
    expect(mutationPanelState(zero, true)).toEqual({
      canApply: false,
      candidateCount: 1,
      changedSteps: [],
      outsideScaleSteps: [],
      densityDelta: 0,
      warnings: [],
    });
  });

  it("muestra posiciones fuera de escala y delta de densidad con signo, dentro de los límites", () => {
    const s = withExceptions(createProject());
    const result = s.batch!.candidates[s.selected!]!;
    const state = mutationPanelState(s, true);
    expect(state.outsideScaleSteps).toEqual(result.exceptions.outsideScaleSteps);
    expect(state.densityDelta).toBe(result.exceptions.densityDelta);
    expect(state.outsideScaleSteps.length).toBeGreaterThan(0);
    expect(state.outsideScaleSteps.length).toBeLessThanOrEqual(2);
    expect(Math.abs(state.densityDelta)).toBe(1);
    expect(state.canApply).toBe(true);
  });

  it("conserva los avisos de pocas variantes", () => {
    const { open } = explore();
    const locks = Array.from({ length: 16 }, (_, index) => ({ index, field: "step" as const }));
    const locked = generateMutation(configureMutation(open, { ...open.config, locks }));
    expect(locked.batch!.warnings).toEqual(["ALL_LOCKED", "NO_VIABLE_CANDIDATE", "INSUFFICIENT_VARIANTS"]);
    expect(mutationPanelState(locked, true)).toMatchObject({
      canApply: false,
      candidateCount: 0,
      warnings: ["ALL_LOCKED", "NO_VIABLE_CANDIDATE", "INSUFFICIENT_VARIANTS"],
    });
    // Elegido un candidato, sus avisos se suman sin repetir los del lote.
    const { chosen } = explore();
    const first = chosen.batch!.candidates[0]!;
    const warned: MutationSession = {
      ...chosen,
      batch: { ...chosen.batch!, warnings: ["INSUFFICIENT_VARIANTS"], candidates: [{ ...first, warnings: ["INSUFFICIENT_VARIANTS", "X"] }] },
    };
    expect(mutationPanelState(warned, true).warnings).toEqual(["INSUFFICIENT_VARIANTS", "X"]);
  });
});

describe("interacciones del panel sobre la sesión", () => {
  it("bloquear un campo o un paso invalida el lote; el paso no borra los campos de abajo", () => {
    const { chosen } = explore();
    const pitch = toggleLock(chosen.config, 3, "pitch");
    expect(pitch.locks).toEqual([{ index: 3, field: "pitch" }]);
    expect(chosen.config.locks).toEqual([]);
    expect(configureMutation(chosen, pitch)).toMatchObject({ batch: null, selected: null, generation: chosen.generation + 1 });

    const step = toggleLock(pitch, 3, "step");
    expect(step.locks).toEqual([{ index: 3, field: "pitch" }, { index: 3, field: "step" }]);
    // Desbloquear el paso no devuelve el permiso de pitch que el usuario había sacado.
    expect(toggleLock(step, 3, "step").locks).toEqual([{ index: 3, field: "pitch" }]);
    expect(toggleLock(pitch, 3, "pitch").locks).toEqual([]);
    expect(configureMutation(chosen, { ...chosen.config, mode: "rhythm" }).batch).toBeNull();
  });

  it("cambiar el origen abre otra sesión: sin bloqueos ni candidato, destino en el nuevo origen", () => {
    const project = createProject();
    const { chosen } = explore(project);
    const locked = generateMutation(configureMutation(chosen, { ...toggleLock(chosen.config, 2, "gate"), intensity: 60 }));
    const { session, destination } = changeSource(project, selectCandidate(locked, 0), "session-2", "C");
    expect(destination).toBe("C");
    expect(session).toMatchObject({ sessionId: "session-2", sourceKey: "C", batch: null, selected: null });
    expect(session.source).toEqual(project.bank.patterns.C);
    expect(session.config).toEqual({ ...locked.config, locks: [] });
  });

  it("editar el origen o deshacer deja el candidato obsoleto; volver al mismo estado lo revalida", () => {
    const project = createProject();
    const { chosen } = explore(project);
    let history = createHistory(project);
    history = commitHistory(history, edited(project, "A"), "edición del paso 1");
    expect(isCurrentSource(chosen, history.current, "session-1")).toBe(false);
    expect(mutationPanelState(chosen, isCurrentSource(chosen, history.current, "session-1")).canApply).toBe(false);
    expect(prepareApply(chosen, history.current, "session-1", "A")).toBeNull();
    history = moveHistory(history, "undo");
    expect(isCurrentSource(chosen, history.current, "session-1")).toBe(true);
    expect(mutationPanelState(chosen, true).canApply).toBe(true);
  });

  it("escuchar candidatos no toca el proyecto; cada candidato tiene un id inmutable", () => {
    const project = createProject();
    const before = projectText(project);
    const { open, generated, chosen } = explore(project);
    expect(auditionId(chosen, 0)).toBe(`session-1:${chosen.generation}:0`);
    expect(auditionId(chosen, null)).toBe(`session-1:${chosen.generation}:A`);
    const regenerated = generateMutation(chosen);
    expect(auditionId(regenerated, 0)).not.toBe(auditionId(chosen, 0));
    expect(auditionId(open, null)).not.toBe(auditionId(generated, null));
    for (const index of [null, 0, 1, 2, 3]) selectCandidate(generated, index);
    expect(projectText(project)).toBe(before);
  });

  it("semilla uint32 validada y siguiente semilla con vuelta", () => {
    expect(parseSeed("42")).toBe(42);
    expect(parseSeed(" 7 ")).toBe(7);
    expect(parseSeed("4294967295")).toBe(4294967295);
    for (const text of ["4294967296", "-1", "1.5", "", "1e3", "abc", "0x10"]) expect(parseSeed(text)).toBeNull();
    expect(nextSeed(41)).toBe(42);
    expect(nextSeed(4294967295)).toBe(0);
  });

  it("reconoce el preset de la política y nada si se tocó un límite", () => {
    for (const preset of ["strict", "experimental", "free"] as const) {
      expect(presetOf(presetPolicy(preset, "D", "frigio"))).toBe(preset);
    }
    const experimental = presetPolicy("experimental", "C", "menor-natural");
    expect(presetOf({ ...experimental, density: { mode: "bounded", maxDelta: 3 } })).toBeNull();
    expect(presetOf({ ...experimental, density: { mode: "exact", maxDelta: 1 } })).toBeNull();
  });
  it("acepta límites 0..16, semillas uint32 y todas las escalas sin tocar el generador del proyecto", () => {
    const project = createProject();
    const before = JSON.stringify(project.generator);
    const { open } = explore(project);
    for (const limit of [0, 8, 16]) {
      const policy = { harmony: { ...open.config.policy.harmony, mode: "bounded" as const, maxNewOutsideScale: limit }, density: { mode: "bounded" as const, maxDelta: limit } };
      const s = configureMutation(open, { ...open.config, seed: 0xffffffff, policy });
      expect(s.config.policy).toEqual(policy);
      expect(s.config.seed).toBe(0xffffffff);
    }
    for (const bad of [-1, 17]) {
      const policy = { ...open.config.policy, density: { mode: "bounded" as const, maxDelta: bad } };
      expect(() => configureMutation(open, { ...open.config, policy })).toThrow();
    }
    for (const scale of Object.keys(SCALES) as ScaleId[]) {
      const policy = presetPolicy("strict", "F", scale);
      expect(configureMutation(open, { ...open.config, policy }).config.policy.harmony.scale).toBe(scale);
    }
    expect(JSON.stringify(project.generator)).toBe(before);
  });
});

describe("salir de MUTATE", () => {
  it("permite volver con la configuración inicial y pide confirmar al modificarla", () => {
    const { open } = explore();
    expect(needsMutationExitConfirmation(open)).toBe(false);
    const configured = configureMutation(open, { ...open.config, intensity: 60 });
    expect(configured.batch).toBeNull();
    expect(needsMutationExitConfirmation(configured)).toBe(true);
  });

  it("seguir explorando conserva el lote, la variante seleccionada y su audición", () => {
    const { chosen } = explore();
    const selected = auditionTarget(chosen, true);
    const mutate = enterScreen("mutate", enterScreen("root", null));
    const pending: { current: Navigation | null } = { current: { route: replaceSection(mutate, "groove") } };
    let live: MutationSession | null = chosen;
    const leave = vi.fn(() => { live = null; });
    expect(needsMutationExitConfirmation(chosen)).toBe(true);
    consumeMutationExit(pending, false, leave);
    consumeMutationExit(pending, true, leave);
    expect(leave).not.toHaveBeenCalled();
    expect(live).toBe(chosen);
    expect(live?.batch).toBe(chosen.batch);
    expect(live?.selected).toBe(0);
    expect(auditionTarget(live!, true)).toEqual(selected);
  });

  it("confirmar devuelve el destino y su foco una sola vez", () => {
    const root = enterScreen("root", null);
    const invoker = { id: "menu-entry-mutate", scrollTop: 100 };
    const mutate = enterScreen("mutate", root, invoker);
    const next = backFrom(mutate);
    const pending: { current: typeof next | null } = { current: next };
    const leave = vi.fn();
    consumeMutationExit(pending, true, leave);
    consumeMutationExit(pending, true, leave);
    expect(leave).toHaveBeenCalledExactlyOnceWith({ route: root, focus: invoker });
  });
});

describe("textos y estados del panel", () => {
  it("distingue variante elegida, sonando y en cola por id de audición", () => {
    const { generated, chosen } = explore();
    const idle = { selected: false, sounding: false, queued: false };
    expect(variantStatus(generated, null, null, false)).toEqual({ ...idle, selected: true });
    expect(variantStatus(chosen, 0, null, false)).toEqual({ ...idle, selected: true });
    // Pedida y todavía no suena: en cola hasta el límite del patrón.
    expect(variantStatus(chosen, 0, auditionId(chosen, null), true)).toEqual({ ...idle, selected: true, queued: true });
    expect(variantStatus(chosen, null, auditionId(chosen, null), true)).toEqual({ ...idle, sounding: true });
    expect(variantStatus(chosen, 0, auditionId(chosen, 0), false)).toEqual({ selected: true, sounding: true, queued: false });
    expect(variantStatus(chosen, 1, auditionId(chosen, 0), false)).toEqual(idle);
    // Un id de otra generación no hace sonar a ninguna tarjeta del lote vigente.
    expect(variantStatus(chosen, 0, `session-1:${chosen.generation - 1}:0`, false)).toEqual({ ...idle, selected: true });
  });

  it("explica por qué no se puede aplicar, o null si se puede", () => {
    const { open, generated, chosen } = explore();
    expect(applyBlockReason(open, true)).toBe("Generá variantes para comparar");
    expect(applyBlockReason(chosen, false)).toBe("El patrón cambió; volvé a generar");
    expect(applyBlockReason(generated, true)).toBe("Elegí una variante B para aplicar");
    expect(applyBlockReason(chosen, true)).toBeNull();
    const zero = selectCandidate(generateMutation(configureMutation(open, { ...open.config, intensity: 0 })), 0);
    expect(applyBlockReason(zero, true)).toBe("Sin cambios: la variante es igual al original");
  });

  it("traduce los avisos del motor y deja visible un código desconocido", () => {
    expect(warningText("ALL_LOCKED")).toBe("Todo está bloqueado: el modo elegido no tiene nada para cambiar");
    expect(warningText("NO_VIABLE_CANDIDATE")).toBe("No hubo variantes posibles dentro de estas reglas");
    expect(warningText("INSUFFICIENT_VARIANTS")).toBe("Menos de 4 variantes: las demás repetían o no cabían en las reglas");
    expect(warningText("OTRO")).toBe("Aviso del motor: OTRO");
  });

  it("muestra el delta de densidad con signo", () => {
    expect(signedDelta(2)).toBe("+2");
    expect(signedDelta(-1)).toBe("−1");
    expect(signedDelta(0)).toBe("±0");
  });

  it("el bloqueo de paso tapa los de campo sin borrarlos; la cola fuera del largo no se toca", () => {
    const { open } = explore();
    const config = toggleLock(toggleLock(open.config, 2, "pitch"), 2, "step");
    expect(lockPadState(config, 2, "step", 16)).toEqual({ pressed: true, overridden: false, inactive: false });
    expect(lockPadState(config, 2, "pitch", 16)).toEqual({ pressed: true, overridden: true, inactive: false });
    expect(lockPadState(config, 2, "gate", 16)).toEqual({ pressed: false, overridden: true, inactive: false });
    expect(lockPadState(config, 3, "gate", 16)).toEqual({ pressed: false, overridden: false, inactive: false });
    expect(lockPadState(config, 12, "step", 12)).toEqual({ pressed: false, overridden: false, inactive: true });
  });
});

describe("ruta de audición del panel", () => {
  it("auditionTarget: original A con id …:A, candidato elegido con su id, y nada si el origen quedó obsoleto", () => {
    const { project, open, generated, chosen } = explore();
    const before = projectText(project);
    expect(auditionTarget(open, true)).toEqual({ id: auditionId(open, null), pattern: open.source });
    expect(auditionTarget(generated, true)!.id).toBe(`session-1:${generated.generation}:A`);
    expect(auditionTarget(chosen, true)).toEqual({ id: auditionId(chosen, 0), pattern: chosen.batch!.candidates[0]!.pattern });
    expect(auditionTarget(chosen, false)).toBeNull();
    expect(auditionTarget(selectCandidate(generated, 99), true)).toBeNull();
    // Elegir qué escuchar no toca el proyecto.
    expect(projectText(project)).toBe(before);
  });
});

describe("confirmación de destino y movimientos del historial", () => {
  it("projectRevision: mismo objeto, misma revisión; cada proyecto nuevo (edición, deshacer, rehacer) otra", () => {
    const project = createProject();
    const changed = edited(project, "B");
    let history = commitHistory(createHistory(project), changed, "edición");
    expect(projectRevision(project)).toBe(projectRevision(project));
    expect(projectRevision(changed)).not.toBe(projectRevision(project));
    const atConfirm = projectRevision(history.current);
    history = moveHistory(history, "undo");
    expect(projectRevision(history.current)).not.toBe(atConfirm);
  });

  it("confirmationKey cambia con la generación y con la revisión del proyecto", () => {
    const { project, generated, chosen } = explore();
    const rev = projectRevision(project);
    expect(confirmationKey(chosen, rev)).toBe(confirmationKey(selectCandidate(chosen, 1), rev));
    expect(confirmationKey(chosen, rev)).not.toBe(confirmationKey(chosen, projectRevision(edited(project, "B"))));
    expect(confirmationKey(generateMutation(generated), rev)).not.toBe(confirmationKey(generated, rev));
  });
});
