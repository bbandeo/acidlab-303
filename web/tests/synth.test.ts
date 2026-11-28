import { expect, it, vi } from "vitest";
import { createProject, DEFAULT_TONE } from "../src/project";
import { clearPattern, type Step } from "../src/domain";
import { AcidSynth, noteEnvelope, driveCurve, driveLevels, volumeGain, vcaCurve, vcaLevels, filterDepths, postHpHz, resoComp, slideTimeConstant } from "../src/synth";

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
