import { describe, expect, it } from "vitest";
import { presetPolicy } from "../src/creative/types";
import {
  applyMutation,
  configureMutation,
  generateMutation,
  isCurrentSource,
  openMutation,
  prepareApply,
  selectCandidate,
} from "../src/creative-ui/session";
import { cloneBank, type Pattern, type PatternKey } from "../src/domain";
import {
  commitHistory,
  createHistory,
  createProject,
  moveHistory,
  parseProjectText,
  projectText,
  type Project,
} from "../src/project";

function explore(project = createProject()) {
  const open = openMutation(project, "session-1", "A");
  const generated = generateMutation(open);
  const chosen = selectCandidate(generated, 0);
  return { project, open, generated, chosen };
}

/** Proyecto con el slot `key` reemplazado, como lo dejaría una edición externa. */
function withPattern(project: Project, key: PatternKey, pattern: Pattern): Project {
  const bank = cloneBank(project.bank);
  bank.patterns[key] = pattern;
  return { ...project, bank };
}

function edited(project: Project, key: PatternKey, index = 0): Project {
  const bank = cloneBank(project.bank);
  const step = bank.patterns[key].steps[index]!;
  step.accent = !step.accent;
  return { ...project, bank };
}

describe("sesión de exploración", () => {
  it("abre con la configuración por defecto del proyecto y sin candidatos", () => {
    const project = createProject({ tonic: "D", scale: "frigio", style: "acid-techno", density: 0.7, seed: 99 });
    expect(openMutation(project, "session-1", "C")).toEqual({
      sessionId: "session-1",
      sourceKey: "C",
      source: project.bank.patterns.C,
      config: { seed: 99, intensity: 25, mode: "mixed", locks: [], policy: presetPolicy("strict", "D", "frigio") },
      batch: null,
      selected: null,
      generation: 0,
    });
  });

  it("genera y selecciona sin escribir el proyecto; configurar invalida", () => {
    const project = createProject();
    const oldText = projectText(project);
    const { open, generated, chosen } = explore(project);
    expect(generated).toMatchObject({ generation: open.generation + 1, selected: null });
    expect(generated.batch!.candidates.length).toBeGreaterThan(1);
    expect(chosen).toMatchObject({ generation: generated.generation, selected: 0 });
    expect(projectText(project)).toBe(oldText);
    expect(configureMutation(chosen, { ...chosen.config, intensity: 50 })).toMatchObject({
      batch: null,
      selected: null,
      generation: chosen.generation + 1,
      config: { intensity: 50 },
    });
    expect(() => configureMutation(chosen, { ...chosen.config, intensity: 101 })).toThrow(/intensity/);
  });

  it("aplica en un solo commit de historial, con deshacer y rehacer", () => {
    const project = createProject();
    const oldText = projectText(project);
    const { chosen } = explore(project);
    expect(projectText(project)).toBe(oldText);
    expect(configureMutation(chosen, { ...chosen.config, intensity: 50 }).batch).toBeNull();
    const ticket = prepareApply(chosen, project, "session-1", "B")!;
    const applied = applyMutation(chosen, ticket, project, "session-1")!;
    expect(applied.bank.patterns.B).toEqual(chosen.batch!.candidates[0]!.pattern);
    expect(applied.bank.patterns.A).toEqual(project.bank.patterns.A);
    expect(applied).toEqual(withPattern(project, "B", chosen.batch!.candidates[0]!.pattern));
    expect(projectText(project)).toBe(oldText);
    const history = commitHistory(createHistory(project), applied, "mutación del patrón B");
    expect(history.past).toHaveLength(1);
    expect(projectText(moveHistory(history, "undo").current)).toBe(oldText);
    expect(moveHistory(moveHistory(history, "undo"), "redo").current).toEqual(applied);
    expect(applyMutation(chosen, ticket, project, "session-2")).toBeNull();
  });

  it("aplica sobre el mismo slot de origen", () => {
    const { project, chosen } = explore();
    const ticket = prepareApply(chosen, project, "session-1", "A")!;
    const applied = applyMutation(chosen, ticket, project, "session-1")!;
    expect(applied.bank.patterns.A).toEqual(chosen.batch!.candidates[0]!.pattern);
    // Ya aplicado, el origen cambió: el mismo ticket no vuelve a aplicar.
    expect(applyMutation(chosen, ticket, applied, "session-1")).toBeNull();
  });

  it("stale candidate never applies after external edit or reopen", () => {
    const { project, chosen } = explore();
    const ticket = prepareApply(chosen, project, "session-1", "B")!;

    const changedSource = edited(project, "A");
    expect(isCurrentSource(chosen, changedSource, "session-1")).toBe(false);
    expect(applyMutation(chosen, ticket, changedSource, "session-1")).toBeNull();
    expect(prepareApply(chosen, changedSource, "session-1", "B")).toBeNull();

    // La cola fuera del largo también es parte del snapshot.
    const shortened = withPattern(project, "A", { ...project.bank.patterns.A, length: 8 });
    const short = explore(shortened).chosen;
    expect(isCurrentSource(short, edited(shortened, "A", 15), "session-1")).toBe(false);

    expect(isCurrentSource(chosen, project, "session-2")).toBe(false);
    expect(prepareApply(chosen, project, "session-2", "B")).toBeNull();
    const reopened = selectCandidate(generateMutation(openMutation(project, "session-2", "A")), 0);
    expect(applyMutation(reopened, ticket, project, "session-2")).toBeNull();

    const policy = presetPolicy("experimental", project.generator.tonic, project.generator.scale);
    const reconfigured = configureMutation(chosen, { ...chosen.config, policy });
    expect(applyMutation(reconfigured, ticket, project, "session-1")).toBeNull();
    const regeneratedPolicy = selectCandidate(generateMutation(reconfigured), 0);
    expect(applyMutation(regeneratedPolicy, ticket, project, "session-1")).toBeNull();

    // Mismo pedido y mismos candidatos, pero otra generación.
    const regenerated = selectCandidate(generateMutation(chosen), 0);
    expect(regenerated.batch).toEqual(chosen.batch);
    expect(applyMutation(regenerated, ticket, project, "session-1")).toBeNull();

    expect(applyMutation(selectCandidate(chosen, 1), ticket, project, "session-1")).toBeNull();
    expect(applyMutation(selectCandidate(chosen, null), ticket, project, "session-1")).toBeNull();
  });

  it("rechaza un lote que no corresponde a la configuración vigente", () => {
    const { project, chosen } = explore();
    const ticket = prepareApply(chosen, project, "session-1", "B")!;
    const mismatched = { ...chosen, config: { ...chosen.config, seed: chosen.config.seed + 1 } };
    expect(prepareApply(mismatched, project, "session-1", "B")).toBeNull();
    expect(applyMutation(mismatched, ticket, project, "session-1")).toBeNull();
  });

  it("revalida el candidato antes de preparar y de aplicar", () => {
    const { project, chosen } = explore();
    const ticket = prepareApply(chosen, project, "session-1", "B")!;
    const [first, ...rest] = chosen.batch!.candidates;
    const pattern = { ...first!.pattern, triplet: !first!.pattern.triplet };
    const tampered = { ...chosen, batch: { ...chosen.batch!, candidates: [{ ...first!, pattern }, ...rest] } };
    expect(prepareApply(tampered, project, "session-1", "B")).toBeNull();
    expect(applyMutation(tampered, ticket, project, "session-1")).toBeNull();
  });

  it("sin lote o con un índice inválido no hay ticket", () => {
    const { project, open, generated, chosen } = explore();
    const ticket = prepareApply(chosen, project, "session-1", "B")!;
    for (const s of [open, generated, selectCandidate(open, 0)]) {
      expect(prepareApply(s, project, "session-1", "B")).toBeNull();
    }
    for (const index of [-1, 0.5, 4, Number.NaN]) {
      const invalid = selectCandidate(chosen, index);
      expect(prepareApply(invalid, project, "session-1", "B")).toBeNull();
      expect(applyMutation(invalid, { ...ticket, candidateIndex: index }, project, "session-1")).toBeNull();
    }
  });

  it("overwrite requires current target snapshot", () => {
    const { project, chosen } = explore();
    const ticket = prepareApply(chosen, project, "session-1", "B")!;
    const changedTarget = edited(project, "B");
    expect(isCurrentSource(chosen, changedTarget, "session-1")).toBe(true);
    expect(applyMutation(chosen, ticket, changedTarget, "session-1")).toBeNull();
    // Un ticket nuevo, tomado sobre el destino vigente, sí aplica.
    const fresh = prepareApply(chosen, changedTarget, "session-1", "B")!;
    expect(applyMutation(chosen, fresh, changedTarget, "session-1")).not.toBeNull();
    // El ticket vale solo para su destino.
    expect(applyMutation(chosen, { ...ticket, destination: "C" }, project, "session-1")).toBeNull();
  });

  it("tone change is preserved", () => {
    const { project, chosen } = explore();
    const ticket = prepareApply(chosen, project, "session-1", "B")!;
    const retoned: Project = { ...project, bpm: 140, swing: 0.5, tone: { ...project.tone, cutoff: 900 } };
    expect(isCurrentSource(chosen, retoned, "session-1")).toBe(true);
    const applied = applyMutation(chosen, ticket, retoned, "session-1");
    expect(applied).toEqual(withPattern(retoned, "B", chosen.batch!.candidates[0]!.pattern));
  });

  it("zero intensity and already equal target create no edit", () => {
    const { project, open, chosen } = explore();
    const zero = selectCandidate(generateMutation(configureMutation(open, { ...open.config, intensity: 0 })), 0);
    expect(zero.batch!.candidates).toHaveLength(1);
    expect(prepareApply(zero, project, "session-1", "A")).toBeNull();
    expect(prepareApply(zero, project, "session-1", "B")).toBeNull();

    const equal = withPattern(project, "B", chosen.batch!.candidates[0]!.pattern);
    expect(prepareApply(chosen, equal, "session-1", "B")).toBeNull();
    const ticket = prepareApply(chosen, project, "session-1", "B")!;
    expect(applyMutation(chosen, ticket, equal, "session-1")).toBeNull();
  });

  it("legacy Project v1 roundtrip preserves accepted pattern", () => {
    const legacy = parseProjectText(JSON.stringify(createProject().bank)).project;
    // Un v1 anterior a Swing y Gate.
    const old: Record<string, unknown> = { ...legacy };
    delete old.swing;
    delete old.gate;
    const { project } = parseProjectText(JSON.stringify(old));
    const { chosen } = explore(project);
    const ticket = prepareApply(chosen, project, "session-1", "B")!;
    const applied = applyMutation(chosen, ticket, project, "session-1")!;
    const reread = parseProjectText(projectText(applied));
    expect(reread.migrated).toBe(false);
    expect(reread.project.version).toBe(1);
    expect(reread.project.bank.patterns.B).toEqual(chosen.batch!.candidates[0]!.pattern);
    expect(projectText(reread.project)).toBe(projectText(applied));
  });

  it("no alias into candidate/source", () => {
    const { project, chosen } = explore();
    const snapshot = structuredClone(chosen);
    const ticket = prepareApply(chosen, project, "session-1", "B")!;
    const applied = applyMutation(chosen, ticket, project, "session-1")!;
    for (const key of ["A", "B", "C", "D"] as const) {
      expect(applied.bank.patterns[key]).not.toBe(project.bank.patterns[key]);
      applied.bank.patterns[key].steps[0]!.octave = 1;
      applied.bank.patterns[key].steps[0]!.note = "B";
    }
    expect(chosen).toEqual(snapshot);

    project.bank.patterns.A.steps[15]!.note = "F#";
    project.bank.patterns.A.length = 3;
    project.generator.seed = 5;
    expect(chosen).toEqual(snapshot);

    expect(chosen.batch!.recipe.source).not.toBe(chosen.source);
    chosen.batch!.candidates[0]!.pattern.steps[0]!.accent = !chosen.source.steps[0]!.accent;
    expect(chosen.source).toEqual(snapshot.source);

    const config = { ...structuredClone(snapshot.config), locks: [{ index: 0, field: "pitch" as const }] };
    const configured = configureMutation(snapshot, config);
    config.locks[0]!.index = 7;
    config.policy.harmony.tonic = "C";
    expect(configured.config.locks).toEqual([{ index: 0, field: "pitch" }]);
    expect(configured.config.policy).toEqual(snapshot.config.policy);
    expect(configured.config.policy).not.toBe(config.policy);
  });

  it("cancel requires no commit", () => {
    const project = createProject();
    const oldText = projectText(project);
    const history = createHistory(project);
    // Cancelar es descartar la sesión: ninguna operación tocó el proyecto ni el historial.
    explore(project);
    prepareApply(explore(project).chosen, project, "session-1", "B");
    expect(history.past).toHaveLength(0);
    expect(history.current).toBe(project);
    expect(projectText(history.current)).toBe(oldText);
  });
});
