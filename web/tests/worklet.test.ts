import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearPattern, type Pattern, type Step } from "../src/domain";
import { AMP_RELEASE_S } from "../src/dsp/envelopes";
import type { VoiceEvent, VoiceMessage } from "../src/dsp/voice";
import { createProject, DEFAULT_TONE } from "../src/project";
import { AcidSynth, stepLength, voiceParams } from "../src/synth";

// El sinte sobre un Web Audio de mentira: interesa qué le llega a la voz del worklet y cuándo hay respaldo.
const silent = clearPattern(createProject().bank.patterns.A);
const note: Step = { note: "C", octave: 0, accent: false, slide: false, gate: "on" };
const pattern = (...steps: Partial<Step>[]): Pattern => ({
  ...silent, length: steps.length, steps: silent.steps.map((rest, i) => steps[i] ? { ...note, ...steps[i] } : rest),
});
const STEP = stepLength(120, false, 0, 0);

let posted: VoiceMessage[];
let nodes: { options: { processorOptions: { messages: VoiceMessage[] } } }[];
let oscillators: number;
let load: () => Promise<void>;
let withWorklet: boolean;
let order: string[];
let delays: { delayTime: { value: number } }[];
/** Tiempos a los que se mandó el delay ya armado. */
let delayTimes: number[];

const param = () => ({
  value: 0, setValueAtTime: () => {}, linearRampToValueAtTime: () => {}, exponentialRampToValueAtTime: () => {},
  setTargetAtTime: () => {}, cancelScheduledValues: () => {},
});
const node = () => ({
  gain: param(), frequency: param(), detune: param(), Q: param(), offset: param(), delayTime: param(),
  threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(),
  connect: <T>(target: T) => target, disconnect: () => {}, start: () => {}, stop: () => {},
});

class FakeContext {
  currentTime = 0;
  sampleRate = 44100;
  destination = {};
  audioWorklet = withWorklet ? { addModule: () => load() } : undefined;
  createGain = node;
  createBiquadFilter = node;
  createWaveShaper = node;
  createDelay = () => {
    const delay = { ...node(), delayTime: { ...param(), setTargetAtTime: (value: number) => { delayTimes.push(value); } } };
    delays.push(delay);
    return delay;
  };
  createDynamicsCompressor = node;
  createConstantSource = node;
  createOscillator = () => {
    oscillators++;
    return node();
  };
  resume = () => Promise.resolve();
  startRendering = () => {
    order.push("render");
    return Promise.resolve("audio");
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  posted = [];
  nodes = [];
  order = [];
  delays = [];
  delayTimes = [];
  oscillators = 0;
  withWorklet = true;
  load = () => Promise.resolve();
  vi.stubGlobal("AudioContext", FakeContext);
  vi.stubGlobal("OfflineAudioContext", FakeContext);
  vi.stubGlobal("AudioWorkletNode", class {
    port = { postMessage: (message: VoiceMessage) => posted.push(message) };
    constructor(_: unknown, __: string, readonly options: (typeof nodes)[number]["options"]) {
      nodes.push(this);
      order.push("node");
    }
    connect() {}
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const events = (messages: VoiceMessage[]): VoiceEvent[] => messages.flatMap((m) => m.type === "event" ? [m.event] : []);

async function playing(p: Pattern, setup: (synth: AcidSynth) => void = () => {}) {
  const synth = new AcidSynth();
  synth.patterns = [p];
  synth.bpm = 120;
  setup(synth);
  await synth.start();
  return synth;
}

function run(synth: AcidSynth, until: number): void {
  const ctx = (synth as unknown as { ctx: FakeContext }).ctx;
  while (ctx.currentTime < until) {
    ctx.currentTime += 0.025;
    vi.advanceTimersByTime(25);
  }
}

it("manda el timbre antes que las notas, sin armar la voz nativa", async () => {
  const synth = await playing(pattern({}));
  expect(posted[0]).toEqual({ type: "params", params: voiceParams(DEFAULT_TONE) });
  expect(events(posted)[0]).toMatchObject({ note: 36, slide: false });
  expect(oscillators).toBe(0);
  synth.stop();
});

it("traduce gate, ligadura, slide y silencio a eventos con tiempo", async () => {
  const synth = await playing(pattern({ accent: true, slide: true }, { note: "D" }, { gate: "tie" }, { gate: "off" }));
  run(synth, 4 * STEP);
  const [a, b, tie, rest] = events(posted);
  const t = a!.t;
  expect(a).toEqual({ t, note: 36, accent: true, slide: false, gateOff: null });
  expect(b).toEqual({ t: t + STEP, note: 38, accent: false, slide: true, gateOff: null });
  expect(tie!.note).toBeNull();
  expect(tie!.gateOff).toBeCloseTo(t + 2 * STEP + 0.55 * STEP);
  expect(rest!.note).toBeNull();
  expect(rest!.gateOff).toBe(rest!.t);
  synth.stop();
});

it("deja lugar para la caída entera con Gate al máximo", async () => {
  const synth = await playing(pattern({}), (s) => { s.gate = 1; });
  const [a] = events(posted);
  expect(a!.gateOff).toBeCloseTo(a!.t + STEP - AMP_RELEASE_S);
  synth.stop();
});

it.each([
  { legacy: false, accent: true },
  { legacy: true, accent: false },
])("con compatibilidad vieja de Accent $legacy, la nota deslizada lleva acento $accent", async ({ legacy, accent }) => {
  const synth = await playing(pattern({ slide: true }, { accent: true }), (s) => {
    s.setTone(legacy ? { ...DEFAULT_TONE, legacySlideAccent: true } : DEFAULT_TONE);
  });
  run(synth, 2 * STEP);
  expect(events(posted)[1]).toMatchObject({ slide: true, accent });
  synth.stop();
});

it("las perillas llegan en vivo; el volumen y el Drive quedan fuera de la voz", async () => {
  const synth = await playing(pattern({}));
  posted = [];
  const tone = { ...DEFAULT_TONE, cutoff: 900, tuning: 3, waveform: "square" as const };
  synth.setTone(tone);
  synth.setVolume(10);
  expect(posted).toEqual([{ type: "params", params: voiceParams(tone) }]);
  expect(posted[0]).toMatchObject({ params: { cutoff: 900, tuning: 3, square: true } });
  synth.stop();
});

it("al cambiar el BPM sonando mueve el cierre que la voz ya tenía", async () => {
  const synth = await playing(pattern({}));
  const [a] = events(posted);
  posted = [];
  synth.bpm = 150;
  expect(posted).toHaveLength(1);
  expect(posted[0]).toMatchObject({ type: "close", replaced: a!.gateOff });
  expect((posted[0] as { at: number }).at).toBeLessThan(a!.gateOff!);
  synth.stop();
});

it("al detener pide descartar lo pendiente", async () => {
  const synth = await playing(pattern({}));
  posted = [];
  synth.stop();
  expect(posted).toEqual([{ type: "stop" }]);
});

it("la primera escucha suelta suena aunque la voz todavía se esté cargando", async () => {
  const synth = new AcidSynth();
  synth.preview(note);
  expect(events(posted)).toEqual([]);
  await vi.advanceTimersByTimeAsync(0);
  expect(events(posted)).toEqual([{ t: 0.01, note: 36, accent: false, slide: false, gateOff: expect.any(Number) }]);
});

it("si se detiene mientras carga, no arranca", async () => {
  let done!: () => void;
  load = () => new Promise((resolve) => { done = resolve; });
  const synth = new AcidSynth();
  synth.patterns = [pattern({})];
  const started = synth.start();
  expect(() => synth.stop()).not.toThrow();
  synth.setTone({ ...DEFAULT_TONE, cutoff: 800 });
  synth.setVolume(20);
  done();
  await started;
  expect(synth.playing).toBe(false);
  expect(events(posted)).toEqual([]);
  // El timbre elegido durante la carga es el que entra.
  expect(posted[0]).toMatchObject({ params: { cutoff: 800 } });
});

it.each([
  { caso: "no hay audioWorklet", setup: () => { withWorklet = false; } },
  { caso: "falla addModule", setup: () => { load = () => Promise.reject(new Error("sin red")); } },
])("si $caso, suenan los nodos nativos", async ({ setup }) => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  setup();
  const synth = await playing(pattern({}));
  expect(oscillators).toBeGreaterThan(0);
  expect(nodes).toEqual([]);
  expect(posted).toEqual([]);
  synth.stop();
  await expect(synth.renderOffline([pattern({})], 120, DEFAULT_TONE, 1)).resolves.toBe("audio");
});

it("el render entrega timbre y notas al crear el nodo, antes de renderizar", async () => {
  await expect(new AcidSynth().renderOffline([pattern({ slide: true }, {})], 120, DEFAULT_TONE, 2)).resolves.toBe("audio");
  expect(order).toEqual(["node", "render"]);
  const { messages } = nodes[0]!.options.processorOptions;
  expect(messages[0]).toEqual({ type: "params", params: voiceParams(DEFAULT_TONE) });
  expect(events(messages)).toHaveLength(4);
  expect(events(messages).map((e) => e.slide)).toEqual([false, true, false, true]);
  expect(events(messages)[2]!.t).toBeCloseTo(2 * STEP);
  expect(posted).toEqual([]);
  expect(oscillators).toBe(0);
});

it.each([{ worklet: true }, { worklet: false }])("el delay sigue al tempo y al tiempo elegido, sonando o detenido (worklet $worklet)", async ({ worklet }) => {
  withWorklet = worklet;
  const synth = await playing(pattern({}));
  expect(delays[0]!.delayTime.value).toBeCloseTo(0.375);
  synth.bpm = 150;
  expect(delayTimes.at(-1)).toBeCloseTo(0.3);
  synth.stop();
  synth.bpm = 100;
  expect(delayTimes.at(-1)).toBeCloseTo(0.45);
  synth.setTone({ ...DEFAULT_TONE, delayDivision: "1/4" });
  expect(delayTimes.at(-1)).toBeCloseTo(0.6);
  // Repetir el tempo o cambiar otra perilla no lo vuelve a mover.
  const sent = delayTimes.length;
  synth.bpm = 100;
  synth.setTone({ ...DEFAULT_TONE, delayDivision: "1/4", cutoff: 900 });
  expect(delayTimes).toHaveLength(sent);
});

it("descuenta del delay lo que el navegador suma en cada vuelta y lo repone a la salida", async () => {
  const extra = 128 / 44100;
  vi.spyOn(AcidSynth.prototype as unknown as { measureLoop(): Promise<void> }, "measureLoop")
    .mockImplementation(async function (this: { loopExtra?: number }) { this.loopExtra = extra; });
  const synth = await playing(pattern({}));
  // La línea realimentada y, fuera del ciclo, la que alinea la salida.
  expect(delays.map((d) => d.delayTime.value)).toEqual([expect.closeTo(0.375 - extra, 9), extra]);
  synth.bpm = 150;
  expect(delayTimes.at(-1)).toBeCloseTo(0.3 - extra, 9);
  synth.setTone({ ...DEFAULT_TONE, delayDivision: "1/4" });
  expect(delayTimes.at(-1)).toBeCloseTo(0.4 - extra, 9);
});
