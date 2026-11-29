import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { atPatternBoundary, requestAudition, type AuditionRoute, type AuditionTarget } from "../src/creative-ui/audition-route";
import { clearPattern, clonePattern, type Note, type Pattern, type Step } from "../src/domain";
import { createProject, DEFAULT_TONE } from "../src/project";
import { AcidSynth, stepLength } from "../src/synth";

const silent = clearPattern(createProject().bank.patterns.A);
const note: Step = { note: "C", octave: 0, accent: false, slide: false, gate: "on" };
/** Un patrón por nota, para reconocerlo en el registro. */
const named = (name: Note, length = 2, triplet = false): Pattern => ({
  ...silent, length, triplet, steps: silent.steps.map(() => ({ ...note, note: name })),
});
const target = (id: string, name: Note, length = 2, triplet = false): AuditionTarget =>
  ({ id, pattern: named(name, length, triplet) });
const empty: AuditionRoute = { active: null, pending: null };

describe("ruta de audición", () => {
  it("queued boundary and cancellation keep immutable route", () => {
    const source = named("G");
    const other = named("A");
    let route: AuditionRoute = { active: null, pending: null };
    const first = { id: "g1-B1", pattern: clonePattern(source) };
    route = requestAudition(route, first, 0);
    expect(route.active).toBeNull();
    const b = atPatternBoundary(route, 1);
    expect(b.choice).toMatchObject({ kind: "audition", target: { id: "g1-B1" } });
    route = requestAudition(b.route, { id: "g1-B2", pattern: other }, 0);
    expect(route.active?.id).toBe("g1-B1");
    expect(atPatternBoundary(route, 1).choice).toMatchObject({ kind: "audition", target: { id: "g1-B2" } });
    route = requestAudition(route, null, 2);
    expect(atPatternBoundary(route, 1).choice).toEqual({ kind: "normal", pi: 2 });
    expect(atPatternBoundary({ active: null, pending: null }, 3).choice).toEqual({ kind: "normal", pi: 3 });
  });

  it("copia el candidato y no modifica la ruta recibida", () => {
    const candidate = target("g1", "G");
    const route = requestAudition(empty, candidate, 0);
    candidate.pattern.steps[0]!.note = "B";
    candidate.pattern.length = 1;
    expect(empty).toEqual({ active: null, pending: null });
    const { route: entered, choice } = atPatternBoundary(route, 0);
    expect(route.active).toBeNull();
    expect(choice).toMatchObject({ target: { pattern: { length: 2 } } });
    expect(entered.active?.pattern.steps[0]!.note).toBe("G");
    // Sin pedidos nuevos repite la misma copia.
    expect(atPatternBoundary(entered, 3).route.active).toBe(entered.active);
  });

  it("cancelar sin nada pedido no toca el transporte normal", () => {
    expect(requestAudition(empty, null, 2)).toEqual(empty);
  });

  it("cancelar antes de entrar vuelve al casillero pedido", () => {
    const route = requestAudition(requestAudition(empty, target("g1", "G"), 0), null, 2);
    expect(atPatternBoundary(route, 1)).toEqual({ route: empty, choice: { kind: "normal", pi: 2 } });
  });

  it.each([-1, 4, 1.5, Number.NaN])("un casillero de vuelta inválido (%s) cae en A", (index) => {
    const route = requestAudition(requestAudition(empty, target("g1", "G"), 0), null, index);
    expect(route.pending).toEqual({ kind: "normal", pi: 0 });
  });
});

// El scheduler real sin Web Audio, igual que en chain.test.ts: reloj a mano y `schedule` registrado.
const param = { cancelScheduledValues: () => {}, setTargetAtTime: () => {} };
const clock = { currentTime: 0, resume: () => Promise.resolve() };
let synth: AcidSynth;
let played: { step: Step; next: Step; t: number }[];
let shown: string[];
let auditioned: string[];

const heard = () => played.map((e) => e.step.note).join("");
const nexts = () => played.map((e) => e.next.note).join("");
const BPM = 120;
const STEP = stepLength(BPM, false, 0, 0);

function run(seconds: number): void {
  for (let passed = 0; passed < seconds - 1e-9; passed += 0.025) {
    clock.currentTime += 0.025;
    vi.advanceTimersByTime(25);
  }
}
/** Avanza hasta que se hayan agendado `count` pasos. */
function until(count: number): void {
  for (let n = 0; played.length < count && n < 4000; n++) run(0.025);
  expect(played).toHaveLength(count);
}

describe("transporte A/B", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clock.currentTime = 0;
    played = [];
    shown = [];
    auditioned = [];
    synth = new AcidSynth();
    Object.assign(synth, {
      ctx: clock, ensure: () => clock, vca: { gain: param }, accentEnv: { offset: param },
      schedule: (step: Step, next: Step, t: number) => { played.push({ step, next, t }); },
    });
    synth.onStep = (i, pi) => { shown.push(`${pi}:${i}`); };
    synth.onAuditionStep = (i, id) => { auditioned.push(`${id}:${i}`); };
    synth.bpm = BPM;
    synth.patterns = [named("C"), named("D"), named("E"), named("F")];
  });

  afterEach(() => {
    synth.stop();
    vi.useRealTimers();
  });

  it("entra recién en el paso 0: los pasos 3 a 6 siguen con el patrón anterior", async () => {
    synth.patterns[0] = named("C", 7);
    await synth.start();
    until(3);
    synth.setAudition(target("g1", "G", 3), 0);
    until(13);
    expect(heard()).toBe("CCCCCCCGGGGGG");
    // El paso que mira slide/tie sale de la ruta elegida.
    expect(nexts().slice(0, 12)).toBe("CCCCCCGGGGGG");
  });

  it("no reescribe una entrada ya decidida: entra en el límite siguiente", async () => {
    await synth.start();
    until(2); // El paso 0 de la vuelta que sigue ya está decidido.
    synth.setAudition(target("g1", "G"), 0);
    until(6);
    expect(heard()).toBe("CCCCGG");
    expect(nexts().slice(0, 5)).toBe("CCCGG");
  });

  it("repite una copia que no cambia aunque cambie el objeto original", async () => {
    await synth.start();
    const candidate = target("g1", "G");
    synth.setAudition(candidate, 0);
    candidate.pattern.steps.forEach((s) => { s.note = "B"; });
    candidate.pattern.length = 1;
    until(8);
    expect(heard()).toBe("CCGGGGGG");
  });

  it("de dos pedidos seguidos gana el último", async () => {
    await synth.start();
    synth.setAudition(target("g1", "G"), 0);
    synth.setAudition(target("g2", "A"), 0);
    until(6);
    expect(heard()).toBe("CCAAAA");
  });

  it("entre candidatos cambia solo en el límite", async () => {
    await synth.start();
    synth.setAudition(target("g1", "G", 4), 0);
    until(3);
    synth.setAudition(target("g2", "A"), 0);
    until(10);
    expect(heard()).toBe("CCGGGGAAAA");
    expect(nexts().slice(0, 9)).toBe("CGGGGAAAA");
  });

  it("cancelar antes de entrar va al casillero de vuelta", async () => {
    await synth.start();
    synth.setAudition(target("g1", "G"), 0);
    synth.setAudition(null, 2);
    synth.selected = 2;
    until(6);
    expect(heard()).toBe("CCEEEE");
  });

  it("al cancelar termina la vuelta en curso y sigue la cadena desde el casillero de vuelta", async () => {
    synth.chain = true;
    await synth.start();
    synth.setAudition(target("g1", "G", 4), 0);
    until(3);
    synth.setAudition(null, 2);
    until(11);
    expect(heard()).toBe("CCGGGGEEFFC");
    expect(nexts().slice(0, 6)).toBe("CGGGGE");
  });

  it("sin cadena, tras volver respeta el patrón elegido", async () => {
    await synth.start();
    synth.setAudition(target("g1", "G"), 0);
    until(3);
    synth.selected = 1;
    synth.setAudition(null, 3);
    until(10);
    expect(heard()).toBe("CCGGFFDDDD");
  });

  it("la cola pedida durante la audición no queda pendiente al volver", async () => {
    synth.chain = true;
    await synth.start();
    synth.setAudition(target("g1", "G"), 0);
    until(3);
    synth.cue(3);
    until(7);
    synth.setAudition(null, 0);
    until(14);
    expect(heard()).toBe("CCGGGGGGCCDDEE");
  });

  it("avisa la audición con id y paso, a su hora, y limpia el cursor al volver", async () => {
    await synth.start();
    synth.setAudition(target("g1", "G"), 0);
    until(3);
    expect(auditioned).toEqual([]); // Agendado, todavía no suena.
    synth.setAudition(null, 0);
    run(5 * STEP);
    expect(auditioned).toEqual(["g1:0", "g1:1", "null:-1"]);
    expect(shown.slice(0, 4)).toEqual(["-1:-1", "0:0", "0:1", "0:0"]);
  });

  it("cada aviso lleva el id con el que se agendó", async () => {
    await synth.start();
    synth.setAudition(target("g1", "G"), 0);
    until(3);
    synth.setAudition(target("g2", "A"), 0);
    until(5); // g2 ya agendado cuando todavía no sonó todo g1.
    run(2 * STEP);
    expect(auditioned.slice(0, 3)).toEqual(["g1:0", "g1:1", "g2:0"]);
  });

  it("no avisa pasos normales mientras suena la audición", async () => {
    synth.setAudition(target("g1", "G"), 0);
    await synth.start();
    run(4 * STEP);
    expect(shown).toEqual(["-1:-1"]);
    expect(auditioned.slice(0, 3)).toEqual(["g1:0", "g1:1", "g1:0"]);
  });

  it("sin audición no llama a onAuditionStep, ni al detener", async () => {
    await synth.start();
    synth.setAudition(null, 2);
    until(6);
    synth.stop();
    expect(heard()).toBe("CCCCCC");
    expect(auditioned).toEqual([]);
  });

  it("detenido guarda el pedido, empieza por él y lo conserva al reiniciar", async () => {
    synth.setAudition(target("g1", "G"), 2);
    await synth.start();
    until(4);
    run(STEP);
    synth.stop();
    expect(auditioned.at(-1)).toBe("null:-1");
    played = [];
    await synth.start();
    until(3);
    expect(heard()).toBe("GGG");
    synth.setAudition(null, 2);
    until(6);
    expect(heard()).toBe("GGGGEE");
  });

  it("detener descarta lo pendiente pero conserva el último pedido", async () => {
    await synth.start();
    synth.setAudition(target("g1", "G"), 0);
    synth.stop();
    played = [];
    auditioned = [];
    await synth.start();
    until(4);
    expect(heard()).toBe("GGGG");
  });

  it("cancelar y detener deja el arranque normal", async () => {
    await synth.start();
    synth.setAudition(target("g1", "G"), 0);
    until(3);
    synth.setAudition(null, 0);
    synth.stop();
    played = [];
    await synth.start();
    until(4);
    expect(heard()).toBe("CCCC");
  });

  it("atiende un pedido hecho mientras start espera el audio", async () => {
    const starting = synth.start();
    synth.setAudition(target("g1", "G"), 0);
    await starting;
    until(2);
    expect(heard()).toBe("GG");
  });

  it("clearAudition olvida el pedido al cambiar de proyecto", async () => {
    synth.setAudition(target("g1", "G"), 2);
    await synth.start();
    until(2);
    synth.stop();
    synth.clearAudition();
    played = [];
    await synth.start();
    until(4);
    expect(heard()).toBe("CCCC");
  });

  it("clearAudition sonando vuelve enseguida a un patrón válido", async () => {
    synth.selected = 2;
    synth.setAudition(target("g1", "G", 8), 2);
    await synth.start();
    until(3);
    synth.clearAudition();
    expect(auditioned.at(-1)).toBe("null:-1");
    until(7);
    expect(heard()).toBe("GGGEEEE");
  });

  it("con un casillero de vuelta inválido no queda un índice fuera de A–D", async () => {
    synth.setAudition(target("g1", "G"), 9);
    await synth.start();
    until(2);
    synth.clearAudition();
    until(4);
    expect(heard()).toBe("GGCC");
  });

  it("usa el largo y el tresillo de la copia, también con largo 1", async () => {
    synth.setAudition(target("g1", "G", 1, true), 0);
    await synth.start();
    until(5);
    const triplet = stepLength(BPM, true, 0, 0);
    for (let i = 1; i < 5; i++) expect(played[i]!.t - played[i - 1]!.t).toBeCloseTo(triplet);
  });

  it("acortar el patrón normal no acorta la copia", async () => {
    synth.setAudition(target("g1", "G", 4), 0);
    await synth.start();
    until(3);
    synth.patterns[0] = named("C", 1);
    run(6 * STEP);
    expect(auditioned.slice(0, 6)).toEqual(["g1:0", "g1:1", "g1:2", "g1:3", "g1:0", "g1:1"]);
  });

  it("tras una pestaña suspendida cambia una sola vez, sin disparar lo vencido", async () => {
    await synth.start();
    synth.setAudition(target("g1", "G"), 0);
    played = [];
    clock.currentTime = 20 * STEP;
    vi.advanceTimersByTime(25);
    expect(played).toHaveLength(1);
    expect(played[0]!.step.note).toBe("G");
    until(4);
    expect(heard()).toBe("GGGG");
  });

  it("nunca escribe en los patrones A–D", async () => {
    const patterns = synth.patterns;
    const items = [...patterns];
    const before = structuredClone(patterns);
    await synth.start();
    synth.setAudition(target("g1", "G", 5), 1);
    until(12);
    synth.setAudition(null, 1);
    until(20);
    synth.stop();
    synth.clearAudition();
    expect(synth.patterns).toBe(patterns);
    expect(synth.patterns).toHaveLength(4);
    synth.patterns.forEach((p, i) => expect(p).toBe(items[i]));
    expect(synth.patterns).toEqual(before);
  });

  it("el render a archivo usa solo lo confirmado", async () => {
    const rendered: string[] = [];
    // Sin Web Audio: se registra lo que el render agenda y se omite el grafo.
    const proto = AcidSynth.prototype as unknown as Record<"buildGraph" | "schedule" | "closeGate", (...args: never[]) => void>;
    vi.spyOn(proto, "buildGraph").mockImplementation(() => {});
    vi.spyOn(proto, "closeGate").mockImplementation(() => {});
    vi.spyOn(proto, "schedule").mockImplementation((...args: unknown[]) => { rendered.push((args[0] as Step).note); });
    vi.stubGlobal("OfflineAudioContext", class { startRendering = () => Promise.resolve({}); });
    try {
      synth.setAudition(target("g1", "G"), 0);
      await synth.renderOffline(synth.patterns, BPM, { ...DEFAULT_TONE, compEnabled: false }, 1);
      expect(rendered.join("")).toBe("CCDDEEFF");
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });
});
