import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearPattern, type Pattern, type Step } from "../src/domain";
import { AcidSynth, nextPosition, stepDuration } from "../src/synth";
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
const STEP = stepDuration(BPM, false);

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
  const triplet = stepDuration(BPM, true);
  const gaps = played.slice(1, 7).map((e, i) => e.t - played[i]!.t);
  for (const [i, gap] of [STEP, triplet, triplet, triplet, STEP, STEP].entries()) expect(gaps[i]).toBeCloseTo(gap);
});

it("tras una pestaña suspendida retoma donde iría la cadena, sin disparar lo vencido", async () => {
  synth.patterns = [named("C", 2), named("D", 2, true), named("E", 2), named("F", 2)];
  synth.chain = true;
  await synth.start();
  const first = played[0]!.t;
  const loop = 6 * STEP + 2 * stepDuration(BPM, true);
  played = [];
  // Diez vueltas enteras y un poco más allá del comienzo de C.
  const resume = first + 10 * loop + 2 * STEP + 2 * stepDuration(BPM, true) - 0.01;
  clock.currentTime = resume;
  vi.advanceTimersByTime(25);
  expect(played).toHaveLength(1);
  expect(played[0]!.step.note).toBe("E");
  expect(played[0]!.t).toBeCloseTo(resume + 0.01);
});
