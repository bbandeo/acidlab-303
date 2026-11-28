import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearPattern, type Pattern, type Step } from "../src/domain";
import { createProject, DEFAULT_TONE } from "../src/project";
import { AcidSynth, loopsDuration, RENDER_TAIL_S, renderTail, stepLength } from "../src/synth";

// El render sin Web Audio: un contexto offline de mentira y el agendado reemplazado por un registro.
const silent = clearPattern(createProject().bank.patterns.A);
const note: Step = { note: "C", octave: 0, accent: false, slide: false, gate: "on" };
const named = (name: "C" | "D", length: number, triplet = false): Pattern => ({
  length, triplet, steps: silent.steps.map(() => ({ ...note, note: name })),
});
const BPM = 120;
const STEP = stepLength(BPM, false, 0, 0);

let contexts: { channels: number; frames: number; rate: number }[];
let played: { step: Step; next: Step; t: number; dur: number }[];
let drums: { kind: string; at: number }[];
let closings: number[];
let takes: Record<string, unknown>[];
/** Deja el gate abierto, como un tie o un slide hacia el paso siguiente. */
let held: boolean;
/** Lo que devuelve el contexto offline. */
let rendered: unknown;

beforeEach(() => {
  contexts = [];
  played = [];
  drums = [];
  closings = [];
  takes = [];
  held = false;
  rendered = "audio";
  vi.stubGlobal("OfflineAudioContext", class {
    constructor(channels: number, frames: number, rate: number) { contexts.push({ channels, frames, rate }); }
    startRendering() { return Promise.resolve(rendered); }
    createBuffer(_: number, length: number) {
      const data = new Float32Array(length);
      return { length, getChannelData: () => data, copyToChannel: (source: Float32Array) => data.set(source) };
    }
  });
  const proto = AcidSynth.prototype as unknown as Record<string, (...args: never[]) => void>;
  // La sonda del delay arma su propio contexto offline; se prueba en synth.test.ts.
  vi.spyOn(proto, "measureLoop").mockImplementation(() => {});
  vi.spyOn(proto, "buildGraph").mockImplementation(function (this: Record<string, unknown>) { takes.push(this); });
  vi.spyOn(proto, "schedule").mockImplementation(function (this: { gateClose: unknown }, ...args: unknown[]) {
    const [step, next, t, dur] = args as [Step, Step, number, number];
    played.push({ step, next, t, dur });
    this.gateClose = held ? null : { at: t, release: 0.01 };
  });
  vi.spyOn(proto, "scheduleDrum").mockImplementation((...args: unknown[]) => {
    drums.push({ kind: args[1] as string, at: args[2] as number });
  });
  vi.spyOn(proto, "closeGate").mockImplementation((...args: unknown[]) => { closings.push(args[0] as number); });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("mide las vueltas con el largo y el tresillo de cada patrón", () => {
  const triplet = stepLength(BPM, true, 0, 0);
  expect(loopsDuration([named("C", 16)], BPM, 1)).toBeCloseTo(2);
  expect(loopsDuration([named("C", 3), named("D", 2, true)], BPM, 4)).toBeCloseTo(4 * (3 * STEP + 2 * triplet));
});

it("agenda todas las vueltas con tiempos absolutos y deja lugar para la cola", async () => {
  const patterns = [named("C", 3), named("D", 2, true)];
  const synth = new AcidSynth();
  synth.swing = 0.5;
  await expect(synth.renderOffline(patterns, BPM, DEFAULT_TONE, 2)).resolves.toBe("audio");
  expect(played.map((e) => e.step.note).join("")).toBe("CCCDDCCCDD");
  const t = stepLength(BPM, true, 0, 0);
  const loop = [1.5 * STEP, 0.5 * STEP, STEP, 1.5 * t, 0.5 * t];
  let at = 0;
  for (const [i, dur] of [...loop, ...loop].entries()) {
    expect(played[i]!.t).toBeCloseTo(at);
    expect(played[i]!.dur).toBeCloseTo(dur);
    at += dur;
  }
  const seconds = loopsDuration(patterns, BPM, 2);
  expect(at).toBeCloseTo(seconds);
  expect(contexts).toEqual([{ channels: 1, frames: Math.ceil((seconds + RENDER_TAIL_S) * 44100), rate: 44100 }]);
});

it("cruza slide y ligadura por los bordes de patrón y de vuelta, como en vivo", async () => {
  await new AcidSynth().renderOffline([named("C", 2), named("D", 1)], BPM, DEFAULT_TONE, 2);
  expect(played.map((e) => e.next.note).join("")).toBe("CDCCDC");
});

it("usa el timbre pedido y el Swing, el Gate, el volumen y el ritmo de la escucha", async () => {
  const synth = new AcidSynth();
  synth.swing = 0.25;
  synth.gate = 0.8;
  synth.rhythm = { kick: true, hats: true };
  synth.setVolume(40);
  const tone = { ...DEFAULT_TONE, cutoff: 900, drive: 60, driveEnabled: true };
  await synth.renderOffline([named("C", 4)], BPM, tone, 2);
  expect(takes).toHaveLength(1);
  expect(takes[0]).not.toBe(synth);
  expect(takes[0]).toMatchObject({ tone, swing: 0.25, gate: 0.8, volume: 40 });
  expect(drums.map((d) => d.kind)).toEqual(["kick", "hats", "kick", "hats"]);
  for (const [i, { at }] of drums.entries()) expect(at).toBeCloseTo(2 * i * STEP);
});

it("sin ritmo activo no agrega bombo ni hats", async () => {
  await new AcidSynth().renderOffline([named("C", 4)], BPM, DEFAULT_TONE, 1);
  expect(drums).toEqual([]);
});

it("cierra al final el gate que quedaba abierto hacia la vuelta siguiente", async () => {
  held = true;
  await new AcidSynth().renderOffline([named("C", 4)], BPM, DEFAULT_TONE, 1);
  expect(closings).toHaveLength(1);
  expect(closings[0]).toBeCloseTo(4 * STEP);
});

it("no agrega otro cierre si el último paso ya cerró", async () => {
  await new AcidSynth().renderOffline([named("C", 4)], BPM, DEFAULT_TONE, 1);
  expect(closings).toEqual([]);
});

it("no toca la reproducción en curso", async () => {
  const synth = new AcidSynth();
  const live = [named("D", 8)];
  synth.patterns = live;
  synth.selected = 0;
  synth.bpm = 100;
  await synth.renderOffline([named("C", 2)], 160, DEFAULT_TONE, 1);
  expect(synth.patterns).toBe(live);
  expect(synth.bpm).toBe(100);
  expect(synth.chain).toBe(false);
  expect(synth.playing).toBe(false);
});

it("suma al final la cola del delay, sin agendar notas de más", async () => {
  const tone = { ...DEFAULT_TONE, delayEnabled: true, delayFeedback: 60 };
  const patterns = [named("C", 4)];
  await new AcidSynth().renderOffline(patterns, BPM, tone, 1);
  const tail = renderTail(tone, BPM);
  expect(tail).toBeGreaterThan(RENDER_TAIL_S + 1);
  expect(contexts[0]!.frames).toBe(Math.ceil((loopsDuration(patterns, BPM, 1) + tail) * 44100));
  expect(played).toHaveLength(4);
});

it("con compresor recorta los 6 ms que el audio sale atrasado, sin cambiar el largo", async () => {
  const patterns = [named("C", 4)];
  const frames = Math.ceil((loopsDuration(patterns, BPM, 1) + RENDER_TAIL_S) * 44100);
  const late = Float32Array.from({ length: frames + 264 }, (_, i) => i);
  rendered = { getChannelData: () => late };
  const audio = await new AcidSynth().renderOffline(patterns, BPM, { ...DEFAULT_TONE, compEnabled: true }, 1);
  expect(contexts[0]!.frames).toBe(frames + 264);
  expect(audio.length).toBe(frames);
  expect(audio.getChannelData(0)[0]).toBe(264);
  expect(audio.getChannelData(0)[frames - 1]).toBe(frames + 263);
});
