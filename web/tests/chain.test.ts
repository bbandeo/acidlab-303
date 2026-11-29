import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearPattern, type Pattern, type Step } from "../src/domain";
import { AcidSynth, nextPosition, stepLength } from "../src/synth";
import { createProject } from "../src/project";

const silent = clearPattern(createProject().bank.patterns.A);
const note: Step = { note: "C", octave: 0, accent: false, slide: false, gate: "on" };
const pattern = (length: number, triplet = false): Pattern => ({ ...silent, length, triplet });

it("avanza dentro del patrón y pasa al siguiente de la cadena al terminar el loop", () => {
  const chain = [pattern(2), pattern(3), pattern(1), pattern(2)];
  expect(nextPosition(chain, 0, 0)).toEqual({ pi: 0, i: 1 });
  expect(nextPosition(chain, 0, 1)).toEqual({ pi: 1, i: 0 });
  expect(nextPosition(chain, 1, 1)).toEqual({ pi: 1, i: 2 });
  expect(nextPosition(chain, 2, 0)).toEqual({ pi: 3, i: 0 });
  expect(nextPosition(chain, 3, 1)).toEqual({ pi: 0, i: 0 });
});

it("deja entrar el patrón en cola recién al final del loop", () => {
  const chain = [pattern(2), pattern(2), pattern(2), pattern(2)];
  expect(nextPosition(chain, 0, 0, 2)).toEqual({ pi: 0, i: 1 });
  expect(nextPosition(chain, 0, 1, 2)).toEqual({ pi: 2, i: 0 });
  expect(nextPosition(chain, 1, 1, 1)).toEqual({ pi: 1, i: 0 });
});

// El scheduler sin Web Audio: un reloj a mano y `schedule` reemplazado por un registro.
const param = { cancelScheduledValues: () => {}, setTargetAtTime: () => {} };
const clock = { currentTime: 0, resume: () => Promise.resolve() };
let synth: AcidSynth;
let played: { step: Step; next: Step; t: number }[];
let shown: string[];

/** Un patrón por letra; cada paso lleva su nota para reconocerlo en el registro. */
const named = (name: "C" | "D" | "E" | "F", length = 2, triplet = false): Pattern => ({
  ...pattern(length, triplet), steps: silent.steps.map(() => ({ ...note, note: name })),
});
const heard = () => played.map((e) => e.step.note).join("");
const BPM = 120;
const STEP = stepLength(BPM, false, 0, 0);

function run(seconds: number): void {
  for (let passed = 0; passed < seconds - 1e-9; passed += 0.025) {
    clock.currentTime += 0.025;
    vi.advanceTimersByTime(25);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  clock.currentTime = 0;
  played = [];
  shown = [];
  synth = new AcidSynth();
  Object.assign(synth, {
    ctx: clock, ensure: () => clock, vca: { gain: param }, accentEnv: { offset: param },
    schedule: (step: Step, next: Step, t: number) => { played.push({ step, next, t }); },
  });
  synth.onStep = (i, pi) => { shown.push(`${pi}:${i}`); };
  synth.bpm = BPM;
  synth.patterns = [named("C"), named("D"), named("E"), named("F")];
});

afterEach(() => {
  synth.stop();
  vi.useRealTimers();
});

it("toca A→B→C→D y vuelve a empezar, informando qué patrón suena", async () => {
  synth.chain = true;
  synth.selected = 2;
  await synth.start();
  run(9 * STEP);
  expect(heard().slice(0, 10)).toBe("CCDDEEFFCC");
  expect(shown.slice(0, 6)).toEqual(["-1:-1", "0:0", "0:1", "1:0", "1:1", "2:0"]);
});

it("sin cadena, el patrón elegido a mano entra al final del loop", async () => {
  synth.patterns[0] = named("C", 4);
  await synth.start();
  synth.selected = 1;
  synth.cue(1);
  run(6 * STEP);
  expect(heard().slice(0, 7)).toBe("CCCCDDD");
});

it("con cadena, el patrón en cola entra al final del loop y la cadena sigue desde ahí", async () => {
  synth.chain = true;
  await synth.start();
  synth.cue(2);
  run(6 * STEP);
  expect(heard().slice(0, 7)).toBe("CCEEFFC");
});

it("elegir el patrón que suena anula la cola", async () => {
  synth.chain = true;
  await synth.start();
  synth.cue(2);
  synth.cue(0);
  run(3 * STEP);
  expect(heard().slice(0, 4)).toBe("CCDD");
});

it("anula la cola aunque la entrada del siguiente patrón ya esté decidida", async () => {
  synth.chain = true;
  await synth.start();
  run(7 * 0.025);
  clock.currentTime += 0.01; // Apenas empieza a sonar el último paso de A.
  vi.advanceTimersByTime(10);
  expect(shown.at(-1)).toBe("0:1");
  expect(heard()).toBe("CC"); // La entrada de B está decidida, pero su primer paso no se agendó.
  synth.cue(2);
  synth.cue(0);
  run(5 * STEP);
  expect(heard().slice(0, 6)).toBe("CCDDEE");
});

it.each([
  { caso: "justo al final, con cadena", chain: true, len: 4, selected: 0 },
  { caso: "pasado el final, con cadena", chain: true, len: 2, selected: 0 },
  { caso: "con un patrón en cola sin cadena", chain: false, len: 4, selected: 1 },
])("si LEN se acorta $caso, el cambio de patrón no espera otra vuelta", async ({ chain, len, selected }) => {
  synth.chain = chain;
  synth.patterns[0] = named("C", 8);
  await synth.start();
  run(3 * STEP);
  expect(heard()).toBe("CCCC");
  synth.patterns[0] = named("C", len);
  synth.selected = selected;
  run(2 * STEP);
  expect(heard()).toBe("CCCCDD");
});

it("olvida la cola al detener", async () => {
  synth.chain = true;
  await synth.start();
  synth.cue(3);
  synth.stop();
  played = [];
  await synth.start();
  run(3 * STEP);
  expect(heard().slice(0, 4)).toBe("CCDD");
});

it("mira el primer paso del patrón que entra, para el slide y la ligadura", async () => {
  synth.chain = true;
  await synth.start();
  run(2 * STEP);
  expect(played[1]!.next.note).toBe("D");
});

it("escucha las ediciones de cualquier patrón de la cadena", async () => {
  synth.chain = true;
  await synth.start();
  synth.patterns = [named("C"), named("F"), named("E"), named("F")];
  run(3 * STEP);
  expect(heard().slice(0, 4)).toBe("CCFF");
});

it("usa el largo y el tresillo de cada patrón", async () => {
  synth.patterns = [named("C", 1), named("D", 3, true), named("E", 1), named("F", 1)];
  synth.chain = true;
  await synth.start();
  run(8 * STEP);
  expect(heard().slice(0, 7)).toBe("CDDDEFC");
  const triplet = stepLength(BPM, true, 0, 0);
  const gaps = played.slice(1, 7).map((e, i) => e.t - played[i]!.t);
  for (const [i, gap] of [STEP, triplet, triplet, triplet, STEP, STEP].entries()) expect(gaps[i]).toBeCloseTo(gap);
});

it("tras una pestaña suspendida retoma donde iría la cadena, sin disparar lo vencido", async () => {
  synth.patterns = [named("C", 2), named("D", 2, true), named("E", 2), named("F", 2)];
  synth.chain = true;
  await synth.start();
  const first = played[0]!.t;
  const loop = 6 * STEP + 2 * stepLength(BPM, true, 0, 0);
  played = [];
  // Diez vueltas enteras y un poco más allá del comienzo de C.
  const resume = first + 10 * loop + 2 * STEP + 2 * stepLength(BPM, true, 0, 0) - 0.01;
  clock.currentTime = resume;
  vi.advanceTimersByTime(25);
  expect(played).toHaveLength(1);
  expect(played[0]!.step.note).toBe("E");
  expect(played[0]!.t).toBeCloseTo(resume + 0.01);
});

it("cancelar una audición que nunca se pidió no altera la cadena ni la cola", async () => {
  const auditioned: (string | null)[] = [];
  synth.onAuditionStep = (_, id) => { auditioned.push(id); };
  synth.chain = true;
  await synth.start();
  synth.cue(2);
  synth.setAudition(null, 3);
  run(6 * STEP);
  synth.clearAudition();
  run(2 * STEP);
  synth.stop();
  expect(heard().slice(0, 9)).toBe("CCEEFFCCD");
  expect(shown.slice(0, 4)).toEqual(["-1:-1", "0:0", "0:1", "2:0"]);
  expect(auditioned).toEqual([]);
});

const gapsOf = (count: number) => played.slice(1, count + 1).map((e, i) => e.t - played[i]!.t);
const expectGaps = (expected: number[]) => {
  for (const [i, gap] of gapsOf(expected.length).entries()) expect(gap).toBeCloseTo(expected[i]!);
};

it("un par de pasos dura siempre dos pasos, con cualquier swing", () => {
  for (const swing of [0, 0.05, 0.33, 0.5, 0.75]) {
    for (const triplet of [false, true]) {
      const d = stepLength(BPM, triplet, 0, 0);
      expect(stepLength(BPM, triplet, swing, 4)).toBeCloseTo(d * (1 + swing));
      expect(stepLength(BPM, triplet, swing, 5)).toBeCloseTo(d * (1 - swing));
      expect(stepLength(BPM, triplet, swing, 4) + stepLength(BPM, triplet, swing, 5)).toBeCloseTo(2 * d);
    }
  }
});

it("aplica el swing por patrón en la cadena; el paso sin pareja de un LEN impar va derecho", async () => {
  synth.patterns = [named("C", 3), named("D", 2, true), named("E", 1), named("F", 2)];
  synth.chain = true;
  synth.swing = 0.5;
  await synth.start();
  run(10 * STEP);
  const t = stepLength(BPM, true, 0, 0);
  expectGaps([1.5 * STEP, 0.5 * STEP, STEP, 1.5 * t, 0.5 * t, STEP, 1.5 * STEP, 0.5 * STEP, 1.5 * STEP]);
});

it("tras una pestaña suspendida retoma en la grilla con swing", async () => {
  synth.patterns[0] = named("C", 3);
  synth.swing = 0.5;
  await synth.start();
  const first = played[0]!.t;
  played = [];
  // Diez vueltas de tres pasos: el segundo paso de la siguiente cae un paso y medio después.
  const resume = first + 30 * STEP + 1.5 * STEP - 0.01;
  clock.currentTime = resume;
  vi.advanceTimersByTime(25);
  // Entran dos en la ventana de agenda: el corto que toca y el que le sigue.
  expect(played).toHaveLength(2);
  expect(played[0]!.t).toBeCloseTo(resume + 0.01);
  expectGaps([0.5 * STEP]);
});

it("con swing, bombo y hats siguen en la grilla", async () => {
  const drums: { kind: string; at: number }[] = [];
  Object.assign(synth, { scheduleDrum: (_: unknown, kind: string, at: number) => drums.push({ kind, at }) });
  synth.patterns[0] = named("C", 8);
  synth.rhythm = { kick: true, hats: true };
  synth.swing = 0.75;
  await synth.start();
  run(8 * STEP);
  expect(drums.slice(0, 5).map((d) => d.kind)).toEqual(["kick", "hats", "kick", "hats", "kick"]);
  for (const [i, { at }] of drums.slice(0, 5).entries()) expect(at - drums[0]!.at).toBeCloseTo(2 * i * STEP);
});

it.each([
  { caso: "sube", bpm: 160 },
  { caso: "baja", bpm: 80 },
])("si el BPM $caso sonando, conserva la posición dentro del paso", async ({ bpm }) => {
  synth.patterns[0] = named("C", 8);
  await synth.start();
  const first = played[0]!.t;
  // A mitad del primer paso, antes de que se agende el segundo.
  clock.currentTime = first + STEP / 2;
  synth.bpm = bpm;
  expect(synth.bpm).toBe(bpm);
  run(3 * STEP);
  // Quedaba medio paso: sigue quedando medio paso, al tempo nuevo.
  const next = stepLength(bpm, false, 0, 0);
  expectGaps([STEP / 2 + next / 2, next]);
});

it("si el paso agendado todavía no empezó, el BPM nuevo le cambia la duración sin moverlo", async () => {
  synth.patterns[0] = named("C", 8);
  await synth.start();
  expect(played[0]!.t).toBeGreaterThan(clock.currentTime);
  synth.bpm = 100;
  synth.bpm = 160; // Los cambios seguidos de un arrastre no acumulan error.
  run(3 * STEP);
  expectGaps([stepLength(160, false, 0, 0), stepLength(160, false, 0, 0)]);
});
