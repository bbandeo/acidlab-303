// Voz 303 completa en TS puro: oscilador → paso-altos → escalera → VCA. Corre dentro del AudioWorklet.
// Recibe notas con tiempo absoluto del AudioContext y las ejecuta en la muestra que les toca.

import { AccentCircuit, AmpEnvelope, FilterEnvelope } from "./envelopes";
import { Ladder, HalfbandDecimator, feedback } from "./ladder";

export const VOICE_PROCESSOR = "acid-voice";

/** El timbre en las unidades de la voz. */
export interface VoiceParams {
  square: boolean;
  /** Semitonos. */
  tuning: number;
  /** Hz. */
  cutoff: number;
  /** 0–1. */
  resonance: number;
  /** Cents que barre la envolvente del filtro, y los que suma el circuito de acento. */
  envCents: number;
  accentCents: number;
  /** Ganancia del VCA que suma el circuito de acento. */
  accentGain: number;
  /** Duración de la envolvente del filtro, en segundos, sin y con acento. */
  decay: number;
  accentDecay: number;
  /** Constante de tiempo del glide, en segundos. */
  slideTau: number;
}

export interface VoiceEvent {
  /** Segundos en el reloj del AudioContext. */
  t: number;
  /** Nota MIDI sin la afinación; null en silencios y ligaduras. */
  note: number | null;
  accent: boolean;
  /** Se llega deslizando desde la nota anterior, sin reatacar. */
  slide: boolean;
  /** Instante en que cierra el gate; null si queda abierto. */
  gateOff: number | null;
}

export type VoiceMessage =
  | { type: "params"; params: VoiceParams }
  | { type: "event"; event: VoiceEvent }
  /** Agenda un cierre del gate; con `replaced`, borra antes los que había desde ese instante. */
  | { type: "close"; at: number; replaced?: number }
  | { type: "stop" };

/** Acción pendiente: una nota o, sin ella, el cierre del gate. */
interface Pending {
  frame: number;
  note?: VoiceEvent;
}

/** Ganancia del VCA sin acento: la misma que la voz nativa. */
export const VCA_BASE = 0.55;
/** Techo del barrido del filtro. */
export const FILTER_CEILING_HZ = 8000;
const PRE_HP_HZ = 30;
/** Nivel con el que el oscilador entra a la escalera: cuánto la satura. */
const LADDER_INPUT = 0.55;
/** Nivel de salida, ajustado para sonar parejo con la voz nativa. */
const OUTPUT_LEVEL = 3.2;
/** Parte de la realimentación que se devuelve como ganancia, para no perder volumen con la resonancia. */
const RESO_MAKEUP = 0.5;
/** Suavizado de las perillas. */
const KNOB_TAU_S = 0.015;
/** Deriva analógica: dos LFO que en total mueven el tono ±3 cents y el corte ±17 (≈ 1 %). */
const DRIFT_HZ = [0.27, 0.19] as const;
const DRIFT_PITCH_CENTS = 3;
const DRIFT_FILTER_CENTS = 17;
/** Cada cuántas muestras se recalcula la deriva. */
const DRIFT_EVERY = 64;

const SMOOTHED = ["tuning", "cutoff", "resonance", "envCents", "accentCents", "accentGain"] as const;

const SILENT: VoiceParams = {
  square: false, tuning: 0, cutoff: 500, resonance: 0, envCents: 0, accentCents: 0, accentGain: 0,
  decay: 0.5, accentDecay: 0.25, slideTau: 0.013,
};

/** Corrección PolyBLEP alrededor del salto de una onda: quita casi todo el aliasing. */
function blep(phase: number, dt: number): number {
  if (phase < dt) {
    const x = phase / dt;
    return x + x - x * x - 1;
  }
  if (phase > 1 - dt) {
    const x = (phase - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

/** Un paso-altos de un polo: la salida es la entrada menos lo que sigue un paso-bajos. */
class HighPass {
  private low = 0;
  private readonly gain: number;

  constructor(hz: number, sampleRate: number) {
    const g = Math.tan(Math.PI * hz / sampleRate);
    this.gain = g / (1 + g);
  }

  process(x: number): number {
    const v = (x - this.low) * this.gain;
    const low = v + this.low;
    this.low = low + v;
    return x - low;
  }
}

export class Voice {
  private queue: Pending[] = [];
  private target = SILENT;
  private current = { ...SILENT };
  private primed = false;
  private readonly amp: AmpEnvelope;
  private readonly filterEnv: FilterEnvelope;
  private readonly accent: AccentCircuit;
  private readonly ladder: Ladder;
  private readonly decimator = new HalfbandDecimator();
  private readonly preHp: HighPass;
  private readonly postHp: HighPass;
  private readonly knobCoef: number;
  private phase = 0;
  /** Frecuencia de la nota (sin afinación) y hacia la que desliza. */
  private freq = 0;
  private freqTarget = 0;
  private accented = false;
  private pitchDrift = 0;
  private filterDrift = 0;

  constructor(private readonly sampleRate: number) {
    this.amp = new AmpEnvelope(sampleRate);
    this.filterEnv = new FilterEnvelope(sampleRate);
    this.accent = new AccentCircuit(sampleRate);
    this.ladder = new Ladder(2 * sampleRate);
    this.preHp = new HighPass(PRE_HP_HZ, 2 * sampleRate);
    this.postHp = new HighPass(PRE_HP_HZ, sampleRate);
    this.knobCoef = 1 - Math.exp(-1 / (KNOB_TAU_S * sampleRate));
  }

  receive(message: VoiceMessage): void {
    if (message.type === "params") {
      this.target = message.params;
      // El primer timbre entra de una; los siguientes, suavizados.
      if (!this.primed) this.current = { ...message.params };
      this.primed = true;
    } else if (message.type === "event") {
      const { event } = message;
      const frame = this.frameAt(event.t);
      // Desde su comienzo, una nota nueva deja sin efecto todo lo pendiente. Un tie o un silencio solo
      // anulan cierres: con el timer atrasado pueden caer en la misma muestra que la nota anterior.
      this.queue = this.queue.filter((p) => p.frame < frame || (event.note === null && p.note));
      if (event.note !== null) this.queue.push({ frame, note: event });
      if (event.gateOff !== null) this.queue.push({ frame: this.frameAt(event.gateOff) });
    } else if (message.type === "close") {
      if (message.replaced !== undefined) {
        const from = this.frameAt(message.replaced);
        this.queue = this.queue.filter((p) => p.note || p.frame < from);
      }
      const frame = this.frameAt(message.at);
      const after = this.queue.findIndex((p) => p.frame > frame);
      this.queue.splice(after < 0 ? this.queue.length : after, 0, { frame });
    } else {
      this.queue = [];
      this.amp.gate = false;
    }
  }

  private frameAt(t: number): number {
    return Math.round(t * this.sampleRate);
  }

  private apply(pending: Pending): void {
    const event = pending.note;
    if (!event) {
      this.amp.gate = false;
      return;
    }
    this.freqTarget = 440 * 2 ** ((event.note! - 69) / 12);
    // Un slide sobre un gate cerrado (llegó tarde o se detuvo en el medio) ataca como una nota suelta.
    if (!event.slide || !this.amp.gate) {
      this.freq = this.freqTarget;
      this.amp.gate = true;
      this.accented = event.accent;
      this.filterEnv.trigger();
    }
    if (event.accent) this.accent.trigger();
  }

  /** Llena `out` con las muestras que empiezan en `frame` (el reloj del contexto, en muestras). */
  render(out: Float32Array, frame: number): void {
    const { sampleRate, current, target, knobCoef, queue } = this;
    const glide = 1 - Math.exp(-1 / (target.slideTau * sampleRate));
    const ceiling = Math.min(FILTER_CEILING_HZ, 0.2 * sampleRate);
    for (let i = 0; i < out.length; i++) {
      const now = frame + i;
      while (queue.length && queue[0]!.frame <= now) this.apply(queue.shift()!);
      if (now % DRIFT_EVERY === 0 || i === 0) {
        const t = now / sampleRate;
        const drift = (Math.sin(2 * Math.PI * DRIFT_HZ[0] * t) + Math.sin(2 * Math.PI * DRIFT_HZ[1] * t)) / 2;
        this.pitchDrift = DRIFT_PITCH_CENTS * drift;
        this.filterDrift = DRIFT_FILTER_CENTS * drift;
      }
      for (const key of SMOOTHED) current[key] += (target[key] - current[key]) * knobCoef;
      const envelope = this.filterEnv.next(this.accented ? target.accentDecay : target.decay);
      const accent = this.accent.next();
      const level = this.amp.next();
      this.freq += (this.freqTarget - this.freq) * glide;
      // En silencio no hace falta calcular ni el oscilador ni el filtro.
      if (level === 0) {
        out[i] = 0;
        continue;
      }
      const pitch = this.freq * 2 ** ((current.tuning + this.pitchDrift / 100) / 12);
      const sweep = envelope * current.envCents + accent * current.accentCents + this.filterDrift;
      const cutoff = Math.max(20, Math.min(ceiling, current.cutoff * 2 ** (sweep / 1200)));
      this.ladder.set(cutoff, current.resonance);
      const dt = pitch / (2 * sampleRate);
      const low = this.ladder.process(this.preHp.process(this.oscillator(dt, target.square)) * LADDER_INPUT);
      const high = this.ladder.process(this.preHp.process(this.oscillator(dt, target.square)) * LADDER_INPUT);
      const filtered = this.postHp.process(this.decimator.process(low, high));
      const makeup = 1 + RESO_MAKEUP * feedback(current.resonance, cutoff);
      out[i] = filtered * makeup * OUTPUT_LEVEL * level * (VCA_BASE + current.accentGain * accent);
    }
  }

  private oscillator(dt: number, square: boolean): number {
    const { phase } = this;
    this.phase = (phase + dt) % 1;
    if (!square) return 2 * phase - 1 - blep(phase, dt);
    return (phase < 0.5 ? 1 : -1) + blep(phase, dt) - blep((phase + 0.5) % 1, dt);
  }
}
