import { expect, it, vi } from "vitest";
import { BPM_RANGE, createProject, DEFAULT_TONE } from "../src/project";
import { clearPattern, type Step } from "../src/domain";
import { AcidSynth, noteEnvelope, driveCurve, driveLevels, volumeGain, vcaCurve, vcaLevels, filterDepths, postHpHz, resoComp, slideTimeConstant, delaySeconds, delayLevels, measureLoopExtra, renderTail, limiterCurve, RENDER_TAIL_S } from "../src/synth";

it("uses legacy attacks at migration values and preserves unaccented amplitude", () => {
  expect(noteEnvelope(DEFAULT_TONE, false)).toEqual({ peak: 0.55, excursion: 2400, decay: 0.12 });
  expect(noteEnvelope(DEFAULT_TONE, true)).toEqual({ peak: 0.9, excursion: 4800, decay: 0.06 });
  const tone = { ...DEFAULT_TONE, envelope: 0, accent: 0, decay: 90 };
  expect(noteEnvelope(tone, true).peak).toEqual(noteEnvelope(tone, false).peak);
  expect(noteEnvelope(tone, false).excursion).toBe(0);
  expect(noteEnvelope(tone, false).decay).toBeGreaterThan(0.12);
});

it("limita el barrido del filtro a 8 kHz", () => {
  for (const cutoff of [150, 500, 2000]) {
    for (const accented of [false, true]) {
      const { excursion } = noteEnvelope({ ...DEFAULT_TONE, cutoff, envelope: 100 }, accented);
      expect(cutoff * 2 ** (excursion / 1200)).toBeLessThanOrEqual(8000.001);
    }
  }
  expect(noteEnvelope({ ...DEFAULT_TONE, cutoff: 150, envelope: 25 }, true).excursion).toBe(2400);
  expect(noteEnvelope({ ...DEFAULT_TONE, cutoff: 2000 }, true).excursion).toBeCloseTo(2400);
});

it("ata el paso-altos y la compensación de volumen a la resonancia", () => {
  const at = (resonance: number) => ({ ...DEFAULT_TONE, resonance });
  expect(postHpHz(at(0))).toBe(30);
  expect(postHpHz(at(15))).toBe(85);
  expect(postHpHz(at(30))).toBe(250);
  expect(resoComp(at(0))).toBe(1);
  expect(resoComp(at(30))).toBeCloseTo(1.35);
});

it("satura el VCA de forma asimétrica y sin continua en reposo", () => {
  const curve = vcaCurve();
  expect(curve[1024]).toBeCloseTo(0);
  expect(Math.abs(curve[0]!)).toBeGreaterThan(curve.at(-1)! + 0.1);
  expect(curve.every((y, i) => i === 0 || y > curve[i - 1]!)).toBe(true);
});

it("conserva el acento de volumen al pasar por la saturación del VCA", () => {
  const curve = vcaCurve();
  const { input, output } = vcaLevels();
  // Interpola entre puntos de la curva, como el WaveShaper.
  const shape = (x: number) => {
    const pos = 1024 + 1024 * x * input;
    const i = Math.floor(pos);
    return (curve[i]! + (curve[i + 1]! - curve[i]!) * (pos - i)) * output;
  };
  // Señal chica: la etapa no cambia el nivel.
  expect(shape(0.2) / 0.2).toBeCloseTo(1, 1);
  // Picos típicos del filtro resonado (~2) por la ganancia del VCA, con Accent al máximo.
  const at = (accented: boolean) => shape(2 * noteEnvelope({ ...DEFAULT_TONE, accent: 50 }, accented).peak);
  const dry = 20 * Math.log10(0.9 / 0.55);
  expect(20 * Math.log10(at(true) / at(false))).toBeGreaterThan(dry - 1);
});

it("reparte el barrido en base y acento sin pasar el techo al mover perillas", () => {
  for (const cutoff of [150, 500, 2000]) {
    for (const envelope of [0, 25, 100]) {
      const tone = { ...DEFAULT_TONE, cutoff, envelope };
      const { base, accent } = filterDepths(tone);
      expect(base).toBe(noteEnvelope(tone, false).excursion);
      expect(accent).toBeGreaterThanOrEqual(0);
      expect(base + accent).toBe(noteEnvelope(tone, true).excursion);
      expect(cutoff * 2 ** ((base + accent) / 1200)).toBeLessThanOrEqual(8000.001);
    }
  }
});

it("varies the compensated saturation curve while retaining symmetry", () => {
  const gentle = driveLevels(10);
  const hot = driveLevels(90);
  expect(hot.input).toBeGreaterThan(gentle.input);
  expect(hot.output).toBeLessThan(gentle.output);
  const curve = driveCurve();
  expect(curve[0]).toBeCloseTo(-curve.at(-1)!);
  expect(curve[1024]).toBe(0);
});

it("keeps the previous output level at the default volume", () => {
  expect(volumeGain(70)).toBeCloseTo(0.98);
  expect(volumeGain(0)).toBe(0);
});

it("completa el 99 % del glide en el tiempo de la perilla Slide", () => {
  for (const slide of [20, 60, 200]) {
    const tau = slideTimeConstant({ ...DEFAULT_TONE, slide });
    expect(1 - Math.exp(-slide / 1000 / tau)).toBeCloseTo(0.99, 2);
  }
});

/** Instantes en que `schedule` cierra el gate de un paso que empieza en 0. */
function closings(gate: number, dur: number, next: Step["gate"] = "on", slide = false) {
  const calls: { target: number; at: number; release: number }[] = [];
  const param = {
    cancelScheduledValues: () => {}, setValueAtTime: () => {}, linearRampToValueAtTime: () => {},
    setTargetAtTime: (target: number, at: number, release: number) => { calls.push({ target, at, release }); },
  };
  const other = { ...param, setTargetAtTime: () => {} };
  const synth = new AcidSynth();
  Object.assign(synth, {
    vca: { gain: param }, accentEnv: { offset: other }, osc: { frequency: other },
    filterEnv: { offset: other }, filterAccentEnv: { offset: other },
  });
  synth.gate = gate;
  const step: Step = { note: "C", octave: 0, accent: false, slide, gate: "on" };
  (synth as unknown as { schedule(step: Step, next: Step, t: number, dur: number): void })
    .schedule(step, { ...step, gate: next }, 0, dur);
  return calls;
}

it("cierra el gate en la parte del paso que indica Gate", () => {
  expect(closings(0.55, 0.125)).toEqual([{ target: 0, at: 0.55 * 0.125, release: 0.01 }]);
  expect(closings(0.1, 0.125)[0]!.at).toBeCloseTo(0.0125);
  expect(closings(0.8, 0.125)[0]!.at).toBeCloseTo(0.1);
});

it("con Gate al máximo cierra apenas antes del reataque, incluso en un paso corto", () => {
  for (const dur of [0.0234, 0.125]) {
    const { at, release } = closings(1, dur)[0]!;
    expect(at).toBeCloseTo(dur - 0.008);
    expect(at + 4 * release).toBeLessThanOrEqual(dur + 1e-9);
  }
});

it("tie y slide sostienen el gate con cualquier Gate", () => {
  expect(closings(0.1, 0.125, "tie")).toEqual([]);
  expect(closings(0.1, 0.125, "on", true)).toEqual([]);
});

/** AudioParam de mentira que evalúa la automatización como Web Audio: eventos ordenados por tiempo. */
function timeline() {
  type Event = { kind: "set" | "ramp" | "target"; value: number; at: number; tau: number };
  let events: Event[] = [];
  const add = (kind: Event["kind"], value: number, at: number, tau = 0) => {
    events.push({ kind, value, at, tau });
    events.sort((a, b) => a.at - b.at);
  };
  return {
    setValueAtTime: (value: number, at: number) => add("set", value, at),
    linearRampToValueAtTime: (value: number, at: number) => add("ramp", value, at),
    setTargetAtTime: (value: number, at: number, tau: number) => add("target", value, at, tau),
    cancelScheduledValues: (from: number) => { events = events.filter((e) => e.at < from); },
    /** Instantes de los reataques. */
    attacks: () => events.filter((e) => e.kind === "set" && e.value === 0).map((e) => e.at),
    valueAt(t: number) {
      let value = 0;
      let at = 0;
      let target: Event | undefined;
      const settle = (time: number) =>
        target ? target.value + (value - target.value) * Math.exp(-(time - target.at) / target.tau) : value;
      for (const event of events) {
        if (event.kind === "ramp") {
          if (t < event.at) return value + (event.value - value) * (t - at) / (event.at - at);
        } else if (event.at > t) break;
        if (event.kind === "target") {
          value = settle(event.at);
          target = event;
        } else {
          value = event.value;
          target = undefined;
        }
        at = event.at;
      }
      return settle(t);
    },
  };
}

/** Sinte con el VCA y el acento sobre líneas de tiempo; lo demás no hace nada. */
function gated(clock = { currentTime: 0, resume: () => Promise.resolve() }) {
  const gain = timeline();
  const offset = timeline();
  const other = timeline();
  const synth = new AcidSynth();
  Object.assign(synth, {
    ctx: clock, ensure: () => clock, vca: { gain }, accentEnv: { offset }, osc: { frequency: other },
    filterEnv: { offset: other }, filterAccentEnv: { offset: other },
  });
  return { synth, gain, offset };
}

const accented: Step = { note: "C", octave: 0, accent: true, slide: false, gate: "on" };

it("cierra el gate aunque Gate caiga antes de que termine el ataque", () => {
  // 160 BPM, swing 75 %: el paso impar dura 23 ms.
  for (const gate of [0.1, 0.15]) {
    const { synth, gain, offset } = gated();
    synth.gate = gate;
    const dur = 60 / 160 / 4 * 0.25;
    (synth as unknown as { schedule(step: Step, next: Step, t: number, dur: number): void })
      .schedule(accented, { ...accented, gate: "off" }, 0, dur);
    for (const param of [gain, offset]) {
      expect(param.valueAt(0.004)).toBeGreaterThan(0.5);
      expect(param.valueAt(dur)).toBeLessThan(0.02);
      expect(param.valueAt(0.5)).toBeCloseTo(0);
    }
  }
});

it.each([
  { gate: 1, from: 120, to: 126, after: 0 },
  { gate: 0.55, from: 80, to: 160, after: 0 },
  { gate: 0.55, from: 80, to: 160, after: 0.1 },
  // Con el cierre ya empezado.
  { gate: 0.55, from: 80, to: 160, after: 0.11 },
  { gate: 1, from: 80, to: 160, after: 0.184 },
  { gate: 0.1, from: 160, to: 80, after: 0.005 },
  { gate: 0.1, from: 80, to: 160, after: 0.001 },
])("subir o bajar el BPM de $from a $to (Gate $gate, a los $after s) no corta la nota de golpe", async ({ gate, from, to, after }) => {
  vi.useFakeTimers();
  const clock = { currentTime: 0, resume: () => Promise.resolve() };
  const { synth, gain, offset } = gated(clock);
  const silent = clearPattern(createProject().bank.patterns.A);
  synth.patterns = [{ ...silent, length: 8, steps: silent.steps.map(() => accented) }];
  synth.gate = gate;
  synth.bpm = from;
  await synth.start();
  const first = 0.05;
  const advance = (until: number) => {
    while (clock.currentTime < until - 1e-9) {
      const ms = Math.min(25, (until - clock.currentTime) * 1000);
      clock.currentTime += ms / 1000;
      vi.advanceTimersByTime(ms);
    }
  };
  advance(first + after);
  synth.bpm = to;
  advance(first + 0.6);
  for (const param of [gain, offset]) {
    const attacks = param.attacks().slice(1);
    expect(attacks.length).toBeGreaterThan(1);
    for (const at of attacks) expect(param.valueAt(at - 1e-6)).toBeLessThan(0.02);
  }
  synth.stop();
  vi.useRealTimers();
});

it("sincroniza el delay con el tempo", () => {
  expect(delaySeconds(120, "1/4")).toBeCloseTo(0.5);
  expect(delaySeconds(120, "3/16")).toBeCloseTo(0.375);
  expect(delaySeconds(120, "1/8")).toBeCloseTo(0.25);
  expect(delaySeconds(120, "1/8T")).toBeCloseTo(0.5 / 3);
  expect(delaySeconds(120, "1/16")).toBeCloseTo(0.125);
  // La línea de retardo mide 1 s: la figura más larga al tempo más lento entra.
  expect(delaySeconds(BPM_RANGE.min, "1/4")).toBeLessThanOrEqual(1);
});

it("con el delay apagado no entra, no sale ni se realimenta nada", () => {
  expect(delayLevels({ ...DEFAULT_TONE, delayMix: 100, delayFeedback: 80 })).toEqual({ send: 0, mix: 0, feedback: 0 });
  expect(delayLevels({ ...DEFAULT_TONE, delayEnabled: true, delayMix: 50, delayFeedback: 60 }))
    .toEqual({ send: 1, mix: 0.5, feedback: 0.6 });
});

it("alarga la cola del render hasta que las repeticiones bajan 60 dB", () => {
  const on = { ...DEFAULT_TONE, delayEnabled: true };
  expect(renderTail(DEFAULT_TONE, 120)).toBe(RENDER_TAIL_S);
  expect(renderTail({ ...on, delayMix: 0 }, 120)).toBe(RENDER_TAIL_S);
  expect(renderTail({ ...on, delayFeedback: 0 }, 120)).toBeCloseTo(RENDER_TAIL_S + 0.375);
  for (const delayFeedback of [5, 40, 80]) {
    const repeats = (renderTail({ ...on, delayFeedback }, 120) - RENDER_TAIL_S) / 0.375;
    expect((delayFeedback / 100) ** (repeats - 1)).toBeLessThanOrEqual(0.001);
    expect((delayFeedback / 100) ** (repeats - 2)).toBeGreaterThan(0.001);
  }
});

it("el limitador no toca lo que está por debajo del codo y nunca llega a recortar", () => {
  const curve = limiterCurve();
  // Entrada dividida por 4: el índice i representa 4·(i − 1024)/1024.
  const level = (i: number) => 4 * (i - 1024) / 1024;
  for (const [i, y] of curve.entries()) {
    if (Math.abs(level(i)) <= 0.8) expect(y).toBeCloseTo(level(i), 6);
    expect(Math.abs(y)).toBeLessThanOrEqual(0.981);
    expect(y).toBeCloseTo(-curve[2048 - i]!, 6);
    if (i) expect(y).toBeGreaterThanOrEqual(curve[i - 1]!);
  }
});

/** Contexto offline de mentira: el delay realimentado repite cada `delayTime` y suma `extra` muestras por vuelta. */
const loopingContext = (extra: number) => class {
  destination = {};
  private frames = 0;
  constructor(_: number, private length: number, private rate: number) {}
  createBuffer = () => ({ getChannelData: () => new Float32Array(1) });
  createBufferSource = () => ({ connect: <T>(target: T) => target, start: () => {} });
  createGain = () => ({ connect: <T>(target: T) => target });
  createDelay = () => {
    const rate = this.rate, setFrames = (frames: number) => { this.frames = frames; };
    return { delayTime: { set value(seconds: number) { setFrames(Math.round(seconds * rate)); } }, connect: <T>(target: T) => target };
  };
  startRendering = () => {
    const data = new Float32Array(this.length);
    for (let at = this.frames, level = 1; at < this.length; at += this.frames + extra, level *= 0.5) data[at] = level;
    return Promise.resolve({ getChannelData: () => data });
  };
};

it.each([0, 128, 256])("mide las %i muestras que el navegador suma a cada vuelta del delay", async (extra) => {
  vi.stubGlobal("OfflineAudioContext", loopingContext(extra));
  await expect(measureLoopExtra(44100)).resolves.toBe(extra);
  vi.unstubAllGlobals();
});

it("sin cómo medir, no compensa el delay", async () => {
  vi.stubGlobal("OfflineAudioContext", undefined);
  await expect(measureLoopExtra(48000)).resolves.toBe(0);
  vi.unstubAllGlobals();
});
