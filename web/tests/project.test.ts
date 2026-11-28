import { expect, it } from "vitest";
import { PATTERN_KEYS } from "../src/domain";
import { seqFiles } from "../src/io";
import { createHistory, createProject, moveHistory, commitHistory, parseProjectText, projectText, addTap, tapBpm, DEFAULT_TONE } from "../src/project";
import { upgradeDraft } from "../src/project-storage";
import { json } from "./fixtures";

it("migrates Bank v1 without changing the pattern exports, including after changing the timbre", async () => {
  const { project: legacy, migrated } = parseProjectText(JSON.stringify(json("examples/f-phrygian-rominimal.json")));
  expect(migrated).toBe(true);
  expect(legacy.tone).toEqual({ ...DEFAULT_TONE, legacySlideAccent: true });
  const edited = { ...legacy, bpm: 132, tone: { ...legacy.tone, drive: 81, driveEnabled: true } };
  expect(parseProjectText(projectText(edited))).toEqual({ project: edited, migrated: false });
  const bytes = (p: typeof legacy) => Promise.all(seqFiles(p.bank).map((file) => file.arrayBuffer()));
  expect(PATTERN_KEYS).toHaveLength(4);
  expect(await bytes(edited)).toEqual(await bytes(legacy));
  expect(() => parseProjectText(projectText(edited).replace('"version": 1', '"version": 99'))).toThrow();
});

it("retains exact revisions, limits undo and replaces the redo branch", () => {
  const initial = createProject();
  let history = createHistory(initial);
  for (let seed = 0; seed < 102; seed++) {
    history = commitHistory(history, { ...initial, generator: { ...initial.generator, seed } }, "Generar");
  }
  expect(history.past).toHaveLength(100);
  const undone = moveHistory(history, "undo");
  expect(undone.current.generator.seed).toBe(100);
  expect(moveHistory(undone, "redo").current).toBe(history.current);
  expect(commitHistory(undone, { ...undone.current, bpm: 144 }, "Tempo").future).toEqual([]);
});

it("can start a new project in a browser without the secure-context UUID API", () => {
  const uuid = crypto.randomUUID;
  try {
    Object.defineProperty(crypto, "randomUUID", { configurable: true, value: undefined });
    const a = createProject();
    const b = createProject();
    expect(a.id).toMatch(/^[\w-]+$/);
    expect(a.id).not.toBe(b.id);
  } finally {
    Object.defineProperty(crypto, "randomUUID", { configurable: true, value: uuid });
  }
});

it("opens projects saved before the Tuning knob existed and round-trips tuning", () => {
  const project = createProject();
  const stored = JSON.parse(projectText(project));
  delete stored.tone.tuning;
  expect(parseProjectText(JSON.stringify(stored)).project.tone.tuning).toBe(0);
  const tuned = { ...project, tone: { ...project.tone, tuning: -5 } };
  expect(parseProjectText(projectText(tuned)).project).toEqual(tuned);
  const outOfRange = JSON.stringify({ ...stored, tone: { ...stored.tone, tuning: 13 } });
  expect(() => parseProjectText(outOfRange)).toThrow(/Tuning/);
});

it("carga con los defaults un proyecto guardado sin forma de onda ni Slide", () => {
  const project = createProject();
  const stored = JSON.parse(projectText(project));
  delete stored.tone.waveform;
  delete stored.tone.slide;
  const opened = parseProjectText(JSON.stringify(stored)).project;
  expect(opened.tone).toMatchObject({ waveform: "saw", slide: 60 });
  expect(projectText(opened)).toBe(projectText(project));
  const edited = { ...project, tone: { ...project.tone, waveform: "square" as const, slide: 145 } };
  expect(parseProjectText(projectText(edited)).project).toEqual(edited);
});

it("rechaza Slide fuera de rango y formas de onda desconocidas", () => {
  const stored = JSON.parse(projectText(createProject()));
  const withTone = (tone: object) => JSON.stringify({ ...stored, tone: { ...stored.tone, ...tone } });
  for (const slide of [19, 201, "60", null]) {
    expect(() => parseProjectText(withTone({ slide }))).toThrow(/Slide/);
  }
  for (const waveform of ["triangle", "sawtooth", null]) {
    expect(() => parseProjectText(withTone({ waveform }))).toThrow(/Forma de onda/);
  }
});

it("completa los borradores viejos sin marcarlos como modificados", () => {
  const project = createProject();
  const stored = JSON.parse(projectText(project));
  delete stored.tone.waveform;
  delete stored.tone.slide;
  const draft = upgradeDraft({ project: stored, baseline: JSON.stringify(stored), session: "s", updated: 1 });
  expect(draft.project).toEqual(project);
  expect(draft.baseline).toBe(projectText(project));
});

it("carga con los defaults un proyecto guardado sin Swing ni Gate y conserva los elegidos", () => {
  const project = createProject();
  const stored = JSON.parse(projectText(project));
  delete stored.swing;
  delete stored.gate;
  const opened = parseProjectText(JSON.stringify(stored)).project;
  expect(opened).toMatchObject({ swing: 0, gate: 0.55 });
  expect(projectText(opened)).toBe(projectText(project));
  const edited = { ...project, swing: 0.75, gate: 0.1 };
  expect(parseProjectText(projectText(edited)).project).toEqual(edited);
  const draft = upgradeDraft({ project: stored, baseline: JSON.stringify(stored), session: "s", updated: 1 });
  expect(draft.project).toEqual(project);
  expect(draft.baseline).toBe(projectText(project));
});

it("rechaza Swing y Gate fuera de rango, sin cambiar los .seq", async () => {
  const project = createProject();
  const stored = JSON.parse(projectText(project));
  const withValues = (values: object) => JSON.stringify({ ...stored, ...values });
  for (const swing of [-0.05, 0.8, "0", null]) expect(() => parseProjectText(withValues({ swing }))).toThrow(/Swing/);
  for (const gate of [0.05, 1.05, "1", null]) expect(() => parseProjectText(withValues({ gate }))).toThrow(/Gate/);
  const bytes = (values: object) => Promise.all(
    seqFiles(parseProjectText(withValues(values)).project.bank).map((file) => file.arrayBuffer()));
  expect(await bytes({ swing: 0.5, gate: 1 })).toEqual(await bytes({}));
});

it("marca el tempo con el promedio de los últimos 4 intervalos", () => {
  const tap = (times: number[]) => tapBpm(times.reduce<number[]>(addTap, []));
  expect(tap([])).toBeNull();
  expect(tap([1000])).toBeNull();
  expect(tap([0, 500])).toBe(120);
  expect(tap([0, 480, 1000])).toBe(120);
  // El primer intervalo (700 ms) ya quedó afuera.
  expect(tap([0, 700, 1200, 1700, 2200, 2700])).toBe(120);
});

it("limita el tap tempo a 80–160 y empieza de nuevo tras una pausa", () => {
  const tap = (times: number[]) => tapBpm(times.reduce<number[]>(addTap, []));
  expect(tap([0, 1500])).toBe(80);
  expect(tap([0, 100])).toBe(160);
  expect(tap([0, 500, 5000])).toBeNull();
  expect(tap([0, 500, 5000, 5400])).toBe(150);
});

const FX = ["delayEnabled", "delayMix", "delayFeedback", "delayDivision", "compEnabled"] as const;

it("carga con los efectos apagados un proyecto o borrador guardado sin ellos", () => {
  const project = createProject();
  expect(project.tone).toMatchObject({ delayEnabled: false, compEnabled: false });
  const stored = JSON.parse(projectText(project));
  for (const key of FX) delete stored.tone[key];
  const opened = parseProjectText(JSON.stringify(stored)).project;
  expect(projectText(opened)).toBe(projectText(project));
  const draft = upgradeDraft({ project: stored, baseline: JSON.stringify(stored), session: "s", updated: 1 });
  expect(draft.project).toEqual(project);
  expect(draft.baseline).toBe(projectText(project));
});

it("conserva los efectos elegidos, que no cambian los .seq", async () => {
  const project = createProject();
  const tone = { ...project.tone, delayEnabled: true, delayMix: 100, delayFeedback: 80, delayDivision: "1/8T" as const, compEnabled: true };
  const edited = { ...project, tone };
  expect(parseProjectText(projectText(edited)).project).toEqual(edited);
  const bytes = (p: typeof project) => Promise.all(seqFiles(p.bank).map((file) => file.arrayBuffer()));
  expect(await bytes(edited)).toEqual(await bytes(project));
});

it("rechaza efectos fuera de rango o de tipo equivocado", () => {
  const stored = JSON.parse(projectText(createProject()));
  const open = (tone: object) => () => parseProjectText(JSON.stringify({ ...stored, tone: { ...stored.tone, ...tone } }));
  for (const delayMix of [-1, 101, "35", null]) expect(open({ delayMix })).toThrow(/Mezcla del delay/);
  for (const delayFeedback of [-1, 81, "40", null]) expect(open({ delayFeedback })).toThrow(/Repeticiones del delay/);
  for (const delayDivision of ["1/2", 0.75, null]) expect(open({ delayDivision })).toThrow(/Tiempo de delay/);
  for (const value of [0, "false", null]) {
    expect(open({ delayEnabled: value })).toThrow(/Delay/);
    expect(open({ compEnabled: value })).toThrow(/Compresor/);
  }
});
