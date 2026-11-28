import { describe, expect, it } from "vitest";
import { AccentCircuit, AmpEnvelope, AMP_ATTACK_S, AMP_RELEASE_S, FilterEnvelope } from "../src/dsp/envelopes";
import { feedback, HalfbandDecimator, K_MAX, Ladder, saturate } from "../src/dsp/ladder";
import { Voice, type VoiceEvent } from "../src/dsp/voice";
import { DEFAULT_TONE, TONE_CONTROLS, type Tone } from "../src/project";
import { voiceParams } from "../src/synth";

const SR = 44100;

/** Amplitud de salida del filtro para un seno chico, ya establecido. */
function gainAt(hz: number, cutoff: number, resonance: number, rate = 2 * SR): number {
  const ladder = new Ladder(rate);
  ladder.set(cutoff, resonance);
  const amplitude = 0.01;
  let max = -Infinity;
  let min = Infinity;
  for (let i = 0; i < rate / 2; i++) {
    const y = ladder.process(amplitude * Math.sin(2 * Math.PI * hz * i / rate));
    if (i > rate / 4) {
      max = Math.max(max, y);
      min = Math.min(min, y);
    }
  }
  return (max - min) / 2 / amplitude;
}

const frequencies = Array.from({ length: 61 }, (_, i) => 100 * 2 ** (i / 8));
const peakGain = (cutoff: number, resonance: number) => Math.max(...frequencies.map((f) => gainAt(f, cutoff, resonance)));

describe("escalera", () => {
  it("satura con x − x³/6 y se queda plana pasada la cumbre", () => {
    expect(saturate(0.5)).toBeCloseTo(0.5 - 0.125 / 6);
    expect(saturate(10)).toBeCloseTo(saturate(Math.SQRT2));
    expect(saturate(-10)).toBeCloseTo(-saturate(Math.SQRT2));
  });

  it("atenúa lo que está bien por encima del corte", () => {
    expect(gainAt(8000, 500, 0)).toBeLessThan(gainAt(100, 500, 0) / 100);
  });

  it("con resonancia 1 el pico es al menos 1,5 veces el de resonancia 0", () => {
    // El rango de la perilla Cutoff.
    for (const cutoff of [150, 500, 2000]) {
      expect(peakGain(cutoff, 1)).toBeGreaterThan(1.5 * peakGain(cutoff, 0));
    }
  });

  it("limita la realimentación a 4 y la afloja entre 3 y 10 kHz", () => {
    expect(feedback(1, 500)).toBe(K_MAX);
    expect(feedback(0, 500)).toBe(0);
    expect(feedback(1, 3000)).toBe(K_MAX);
    expect(feedback(1, 6000)).toBeLessThan(K_MAX);
    expect(feedback(1, 10000)).toBeLessThan(feedback(1, 6000));
    expect(feedback(1, 15000)).toBe(feedback(1, 10000));
  });

  it("se apaga solo, aun con la resonancia al máximo", () => {
    for (const cutoff of [20, 150, 500, 2000, 8000]) {
      const ladder = new Ladder(2 * SR);
      ladder.set(cutoff, 1);
      for (let i = 0; i < 2000; i++) ladder.process(i % 200 < 100 ? 2 : -2);
      let tail = 0;
      for (let i = 0; i < 4 * SR; i++) {
        const y = ladder.process(0);
        if (i > 3 * SR) tail = Math.max(tail, Math.abs(y));
      }
      expect(tail).toBeLessThan(1e-4);
    }
  });

  it("no explota ni da NaN con entradas enormes y el corte saltando", () => {
    const ladder = new Ladder(2 * SR);
    for (let i = 0; i < 50000; i++) {
      ladder.set(i % 2 ? 20 : 0.2 * SR, 1);
      const y = ladder.process(i % 3 ? 1e6 : -1e6);
      expect(Math.abs(y)).toBeLessThan(10);
    }
  });

  it("la media banda deja pasar los graves y frena lo que se plegaría", () => {
    const level = (hz: number) => {
      const decimator = new HalfbandDecimator();
      let peak = 0;
      for (let i = 0; i < 4000; i++) {
        const at = (n: number) => Math.sin(2 * Math.PI * hz * n / (2 * SR));
        const y = decimator.process(at(2 * i), at(2 * i + 1));
        if (i > 100) peak = Math.max(peak, Math.abs(y));
      }
      return peak;
    };
    expect(level(1000)).toBeCloseTo(1, 2);
    expect(level(10000)).toBeGreaterThan(0.95);
    expect(level(32000)).toBeLessThan(0.01);
  });
});

describe("envolventes", () => {
  it("ataca en 1 ms, sostiene y cae en 16 ms", () => {
    const amp = new AmpEnvelope(SR);
    amp.gate = true;
    const run = (seconds: number) => {
      for (let i = 0; i < Math.ceil(seconds * SR); i++) amp.next();
      return amp.level;
    };
    expect(run(AMP_ATTACK_S / 2)).toBeCloseTo(0.5, 1);
    expect(run(AMP_ATTACK_S)).toBe(1);
    expect(run(1)).toBe(1);
    amp.gate = false;
    expect(run(AMP_RELEASE_S / 2)).toBeCloseTo(0.5, 1);
    expect(run(AMP_RELEASE_S)).toBe(0);
  });

  it("la envolvente del filtro cae como potencia y termina justo en su duración", () => {
    const env = new FilterEnvelope(1000);
    expect(env.next(1)).toBe(0);
    env.trigger();
    const values = Array.from({ length: 1002 }, () => env.next(1));
    expect(values[0]).toBe(1);
    expect(values[500]).toBeCloseTo(0.125);
    expect(values[999]).toBeGreaterThan(0);
    expect(values[1001]).toBe(0);
  });

  it("un acento suelto llega a 1 y los acentos seguidos se apilan", () => {
    const circuit = new AccentCircuit(SR);
    const peakOfStep = () => {
      circuit.trigger();
      let peak = 0;
      for (let i = 0; i < SR * 0.117; i++) peak = Math.max(peak, circuit.next());
      return peak;
    };
    const peaks = [peakOfStep(), peakOfStep(), peakOfStep()];
    expect(peaks[0]).toBeCloseTo(1, 2);
    expect(peaks[1]).toBeGreaterThan(peaks[0]! + 0.15);
    expect(peaks[2]).toBeGreaterThan(peaks[1]!);
    // Tras una pausa vuelve a cero.
    for (let i = 0; i < SR * 2; i++) circuit.next();
    expect(circuit.next()).toBeLessThan(1e-6);
  });
});

const note = (t: number, extra: Partial<VoiceEvent> = {}): VoiceEvent =>
  ({ t, note: 36, accent: false, slide: false, gateOff: t + 0.06, ...extra });

function voice(tone: Partial<Tone> = {}, sampleRate = SR) {
  const v = new Voice(sampleRate);
  v.receive({ type: "params", params: voiceParams({ ...DEFAULT_TONE, ...tone }) });
  let frame = 0;
  /** Renderiza hasta el instante `until`, en bloques como los del worklet. */
  const render = (until: number) => {
    const out = new Float32Array(Math.round(until * sampleRate) - frame);
    for (let at = 0; at < out.length; at += 128) v.render(out.subarray(at, at + 128), frame + at);
    frame += out.length;
    return out;
  };
  return { v, render, send: (event: VoiceEvent) => v.receive({ type: "event", event }) };
}

const peak = (x: Float32Array) => x.reduce((max, y) => Math.max(max, Math.abs(y)), 0);
const slice = (x: Float32Array, from: number, to: number) => x.subarray(Math.round(from * SR), Math.round(to * SR));
const first = (x: Float32Array) => x.findIndex((y) => y !== 0);
/** Frecuencia fundamental aproximada por cruces ascendentes. */
function pitch(x: Float32Array): number {
  const ups: number[] = [];
  let low = false;
  // La señal es asimétrica: cada umbral va con su extremo.
  const floor = x.reduce((min, y) => Math.min(min, y), 0) / 2;
  const top = x.reduce((max, y) => Math.max(max, y), 0) / 2;
  x.forEach((y, i) => {
    if (y < floor) low = true;
    else if (low && y > top) {
      ups.push(i);
      low = false;
    }
  });
  return (ups.length - 1) * SR / (ups.at(-1)! - ups[0]!);
}

describe("voz", () => {
  it("empieza y termina en la muestra que pide el evento", () => {
    const { send, render } = voice();
    send(note(0.01, { gateOff: 0.05 }));
    const out = render(0.2);
    const start = Math.round(0.01 * SR);
    expect(first(out)).toBeGreaterThanOrEqual(start);
    expect(first(out)).toBeLessThanOrEqual(start + 2);
    expect(peak(slice(out, 0.02, 0.05))).toBeGreaterThan(0.1);
    expect(peak(slice(out, 0.05 + AMP_RELEASE_S + 0.001, 0.2))).toBe(0);
  });

  it("ejecuta enseguida lo que llega tarde", () => {
    const { send, render } = voice();
    render(0.1);
    send(note(0.02, { gateOff: 0.15 }));
    expect(peak(render(0.13))).toBeGreaterThan(0.1);
  });

  it("al detener descarta lo pendiente y se apaga en la caída", () => {
    const { v, send, render } = voice();
    send(note(0, { gateOff: null }));
    send(note(0.5));
    render(0.1);
    v.receive({ type: "stop" });
    const out = render(0.8);
    expect(peak(out.subarray(Math.ceil((AMP_RELEASE_S + 0.001) * SR)))).toBe(0);
  });

  it("mueve el cierre agendado cuando cambia el tempo", () => {
    for (const at of [0.03, 0.2]) {
      const { v, send, render } = voice();
      send(note(0, { gateOff: 0.1 }));
      render(0.01);
      v.receive({ type: "close", at, replaced: 0.1 });
      const out = render(0.4);
      const heard = (t: number) => peak(slice(out, t - 0.01, t - 0.005));
      expect(heard(at - 0.001)).toBeGreaterThan(0.05);
      expect(peak(slice(out, at - 0.01 + AMP_RELEASE_S + 0.001, 0.39))).toBe(0);
    }
  });

  it("una nota nueva anula el cierre que quedaba pendiente después de ella", () => {
    const { send, render } = voice();
    send(note(0, { gateOff: 0.1 }));
    send(note(0.05, { gateOff: 0.2 }));
    expect(peak(slice(render(0.19), 0.14, 0.19))).toBeGreaterThan(0.05);
  });

  it("una ligadura que cae en la misma muestra que su nota no la borra", () => {
    const { send, render } = voice();
    send(note(0.01, { gateOff: null }));
    send(note(0.01, { note: null, gateOff: 0.13 }));
    const out = render(0.3);
    expect(peak(slice(out, 0.02, 0.13))).toBeGreaterThan(0.1);
    expect(peak(slice(out, 0.13 + AMP_RELEASE_S + 0.001, 0.3))).toBe(0);
  });

  it("un silencio en la misma muestra que una nota deja el gate cerrado", () => {
    const { send, render } = voice();
    send(note(0.01, { gateOff: null }));
    send(note(0.01, { note: null, gateOff: 0.01 }));
    expect(peak(render(0.1))).toBe(0);
  });

  it("desliza hasta la nota nueva y afina en vivo", () => {
    const { v, send, render } = voice({ cutoff: 2000, envelope: 0, resonance: 0, slide: 100 });
    send(note(0, { gateOff: null }));
    send(note(0.2, { note: 48, slide: true, gateOff: null }));
    const out = render(0.8);
    const low = pitch(slice(out, 0.05, 0.2));
    expect(low).toBeCloseTo(65.4, -1);
    expect(pitch(slice(out, 0.5, 0.8))).toBeCloseTo(2 * 65.4, -1);
    v.receive({ type: "params", params: voiceParams({ ...DEFAULT_TONE, cutoff: 2000, envelope: 0, resonance: 0, tuning: 12 }) });
    expect(pitch(slice(render(1.6), 0.4, 0.8))).toBeCloseTo(4 * 65.4, -1);
  });

  it("con slide no vuelve a atacar el filtro", () => {
    const tail = (slide: boolean) => {
      const { send, render } = voice({ envelope: 100 });
      send(note(0, { gateOff: null }));
      send(note(1, { slide, gateOff: null }));
      return slice(render(1.1), 1.005, 1.05);
    };
    const energy = (x: Float32Array) => x.reduce((sum, y, i) => sum + (i ? (y - x[i - 1]!) ** 2 : 0), 0);
    // Con reataque el filtro se abre de nuevo y entran muchos más agudos.
    expect(energy(tail(false))).toBeGreaterThan(2 * energy(tail(true)));
  });

  it("los acentos seguidos suenan cada vez más fuerte", () => {
    const { send, render } = voice({ accent: 100, envelope: 0, resonance: 0 });
    const peaks = [0, 1, 2].map((i) => {
      send(note(i * 0.117, { accent: true }));
      return peak(render((i + 1) * 0.117));
    });
    expect(peaks[1]).toBeGreaterThan(peaks[0]! * 1.03);
    expect(peaks[2]).toBeGreaterThan(peaks[1]!);
  });

  it("se apaga sola después de la última nota", () => {
    const { send, render } = voice({ resonance: 30 });
    send(note(0, { accent: true }));
    expect(peak(slice(render(0.5), 0.2, 0.5))).toBe(0);
  });

  it("no da NaN ni se dispara en los extremos de las perillas", () => {
    const ends = (key: keyof typeof TONE_CONTROLS) => [TONE_CONTROLS[key].min, TONE_CONTROLS[key].max];
    for (const sampleRate of [22050, 44100, 96000]) {
      for (const cutoff of ends("cutoff")) {
        for (const resonance of ends("resonance")) {
          for (const waveform of ["saw", "square"] as const) {
            for (const end of [0, 1]) {
              const at = (key: keyof typeof TONE_CONTROLS) => ends(key)[end]!;
              const { send, render } = voice({
                cutoff, resonance, waveform, envelope: at("envelope"), decay: at("decay"), accent: 100,
                tuning: at("tuning"), slide: at("slide"),
              }, sampleRate);
              for (let i = 0; i < 8; i++) {
                send(note(i * 0.03, { note: i % 2 ? 59 : 24, accent: true, slide: i % 3 === 2, gateOff: i % 3 ? i * 0.03 + 0.02 : null }));
              }
              const out = render(0.3);
              expect(out.every(Number.isFinite)).toBe(true);
              expect(peak(out)).toBeLessThan(12);
            }
          }
        }
      }
    }
  });
});
