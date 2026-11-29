// Preview Web Audio estilo 303: voz → saturación del VCA → Drive (+ delay) → compresor → volumen → limitador.
// La voz corre en un AudioWorklet (escalera de diodos, ver dsp/voice.ts); sin worklet la reemplazan nodos nativos:
// saw o cuadrada → paso-altos → lowpass resonante → paso-altos → VCA.
// Scheduler con look-ahead ("A Tale of Two Clocks"): el timer solo agenda; el reloj es AudioContext.
// El render a archivo usa el mismo grafo y el mismo agendado sobre un OfflineAudioContext.

import { atPatternBoundary, requestAudition, returnSlot, type AuditionRoute, type AuditionTarget } from "./creative-ui/audition-route";
import { semitone, type Pattern, type Step } from "./domain";
import { AMP_RELEASE_S } from "./dsp/envelopes";
import { FILTER_CEILING_HZ, VCA_BASE, VOICE_PROCESSOR, type VoiceMessage, type VoiceParams } from "./dsp/voice";
import voiceUrl from "./worklet/voice-processor.ts?worker&url";

import { DEFAULT_TONE, GROOVE_CONTROLS, TONE_CONTROLS, type DelayDivision, type Tone } from "./project";

const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD_S = 0.1;
const PRE_HP_HZ = 30;
/** Q de un biquad paso-altos Butterworth (Web Audio lo expresa en dB): sin pico en el corte. */
const FLAT_Q_DB = -3;
/** Deriva analógica: frecuencia de cada LFO; las profundidades (en cents) se suman entre los dos. */
const DRIFT_HZ = [0.27, 0.19];
const DRIFT_PITCH_CENTS = 3;
const DRIFT_FILTER_CENTS = 17; // ≈ ±1 % del corte
/** Rango de entrada que cubre la curva del VCA, para que los picos de resonancia no recorten en seco. */
const VCA_RANGE = 4;
const VCA_BIAS = 0.12;
/** Nivel con el que la señal entra a la curva (se recupera a la salida): bajo, para que sature suave y el acento se note. */
const VCA_LEVEL = 0.3;

const ATTACK_S = 0.004;
/** El gate nunca cierra antes: una rampa de ataque posterior al cierre lo pisaría y la nota quedaría abierta. */
const MIN_OPEN_S = 0.005;
/** Release del gate; se acorta si queda poco hasta el paso siguiente. */
const RELEASE_S = 0.01;
const releaseBefore = (gap: number) => Math.min(RELEASE_S, gap / 4);
/** Margen mínimo entre el cierre del gate y el paso que sigue: con Gate al máximo, el reataque no chasquea. */
const GATE_GAP_S = 0.008;
/** Frecuencia de muestreo del render a archivo. */
const RENDER_RATE = 44100;
/** Duración de la envolvente del filtro en el worklet con Decay al medio; con acento, la mitad. */
const VOICE_DECAY_S = 0.48;
/** Cents que el circuito de acento suma al corte con Accent al máximo, aun con Envelope en 0. */
const VOICE_ACCENT_CENTS = 1200;
/** Cola del render después del último paso: entran el release del gate y el bombo, que dura 0,34 s. */
export const RENDER_TAIL_S = 0.5;

/** Duración de cada figura del delay, en negras. */
const DELAY_BEATS: Record<DelayDivision, number> = { "1/16": 0.25, "1/8T": 1 / 3, "1/8": 0.5, "3/16": 0.75, "1/4": 1 };
/** Alcanza para la figura más larga al tempo más lento. */
const DELAY_MAX_S = 1;
/** Filtros de la realimentación del delay: cada repetición pierde graves y agudos. */
const DELAY_HP_HZ = 200;
const DELAY_LP_HZ = 3000;
/** Nivel, respecto de la primera repetición, a partir del cual la cola se da por terminada (−60 dB). */
const DELAY_FLOOR = 0.001;
/** Ajustes del compresor. El nodo suma por su cuenta una ganancia de compensación. */
const COMPRESSOR = { threshold: -14, ratio: 2.5, knee: 6, attack: 0.01, release: 0.15 };
/** Anticipación fija de DynamicsCompressorNode: lo que se atrasa el audio que pasa por él. */
const COMPRESSOR_LATENCY_S = 0.006;
/** El limitador no toca nada por debajo del codo y nunca pasa del techo. */
const LIMITER_KNEE = 0.8;
const LIMITER_CEILING = 0.98;
/** Rango de entrada que cubre su curva. */
const LIMITER_RANGE = 4;

export const delaySeconds = (bpm: number, division: DelayDivision) => 60 / bpm * DELAY_BEATS[division];

/** Retardo de la sonda de `measureLoopExtra`, en muestras: más largo que un bloque de render. */
const PROBE_FRAMES = 512;

/**
 * Muestras que este navegador le suma a cada vuelta de un delay realimentado: Chromium agrega un bloque
 * de render (128) y Firefox ninguna. Se mide con un impulso, porque la especificación no obliga a ninguna
 * de las dos cosas. Si no se puede medir, 0.
 */
export async function measureLoopExtra(sampleRate: number): Promise<number> {
  try {
    const ctx = new OfflineAudioContext(1, 3 * PROBE_FRAMES, sampleRate);
    const impulse = ctx.createBuffer(1, 1, sampleRate);
    impulse.getChannelData(0)[0] = 1;
    const source = ctx.createBufferSource();
    source.buffer = impulse;
    const delay = ctx.createDelay(1);
    delay.delayTime.value = PROBE_FRAMES / sampleRate;
    const loop = ctx.createGain();
    source.connect(delay).connect(ctx.destination);
    delay.connect(loop).connect(delay);
    source.start();
    const data = (await ctx.startRendering()).getChannelData(0);
    // La segunda repetición, la primera que dio una vuelta, tendría que caer en 2 · PROBE_FRAMES.
    let at = Math.floor(1.5 * PROBE_FRAMES);
    for (let i = at + 1; i < data.length; i++) if (Math.abs(data[i]!) > Math.abs(data[at]!)) at = i;
    return data[at] ? Math.max(0, at - 2 * PROBE_FRAMES) : 0;
  } catch {
    return 0;
  }
}

/** Ganancias del delay: apagado no entra, no sale ni se realimenta nada. */
export function delayLevels(tone: Tone) {
  const on = Number(tone.delayEnabled);
  return { send: on, mix: on * tone.delayMix / 100, feedback: on * tone.delayFeedback / 100 };
}

/** Cola que necesita el render: la fija y, con delay audible, lo que tardan en apagarse las repeticiones. */
export function renderTail(tone: Tone, bpm: number): number {
  const { mix, feedback } = delayLevels(tone);
  if (!mix) return RENDER_TAIL_S;
  const repeats = feedback ? 1 + Math.ceil(Math.log(DELAY_FLOOR) / Math.log(feedback)) : 1;
  return RENDER_TAIL_S + repeats * delaySeconds(bpm, tone.delayDivision);
}

/** Duración del paso `i`: con swing, el par se alarga lo mismo que se acorta el impar que le sigue. */
export function stepLength(bpm: number, triplet: boolean, swing: number, i: number): number {
  return 60 / bpm / (triplet ? 3 : 4) * (i % 2 ? 1 - swing : 1 + swing);
}

/** Duración de `loops` vueltas de los patrones en fila. El swing no la cambia: se compensa de a pares. */
export const loopsDuration = (patterns: readonly Pattern[], bpm: number, loops: number) =>
  loops * patterns.reduce((total, p) => total + p.length * stepLength(bpm, p.triplet, 0, 0), 0);

/** Swing que le toca al paso `i`: el que queda sin pareja al final de un LEN impar va derecho y no corre el tempo. */
export const pairSwing = (swing: number, i: number, length: number) => (i | 1) < length ? swing : 0;

export function midiOf(step: Step): number {
  return 36 + 12 * step.octave + semitone(step.note); // C2 = octava 0
}

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

export function noteEnvelope(tone: Tone, accented: boolean) {
  return {
    peak: accented ? VCA_BASE + 0.35 * (tone.accent / 50) : VCA_BASE,
    // En cents sobre el cutoff (se aplica a filter.detune).
    excursion: Math.min(
      (accented ? 4800 : 2400) * (tone.envelope / 50),
      1200 * Math.log2(FILTER_CEILING_HZ / tone.cutoff),
    ),
    decay: (accented ? 0.06 : 0.12) * 4 ** ((tone.decay - 50) / 50),
  };
}

/** Excursión del filtro en cents, partida en lo que barre toda nota y lo que suma el acento. */
export function filterDepths(tone: Tone) {
  const base = noteEnvelope(tone, false).excursion;
  return { base, accent: noteEnvelope(tone, true).excursion - base };
}

/** 70 % ≈ ganancia unitaria, el nivel que tenía la app antes de la perilla Volume. */
export const volumeGain = (volume: number) => 1.4 * volume / 100;

const saturation = (x: number) => Math.tanh(4 * x) * 0.25;
const driveGain = (amount: number) => 0.25 + 1.75 * amount / 100;
const driveCompensation = (gain: number) => gain ** -0.75;
const waveshaperCurve = (transform: (x: number) => number) =>
  Float32Array.from({ length: 2049 }, (_, i) => transform((i - 1024) / 1024));
export function driveCurve(): Float32Array<ArrayBuffer> {
  return waveshaperCurve(saturation);
}

const softClip = (x: number) => x / Math.sqrt(1 + x * x);
/** Ganancias alrededor de la curva del VCA; en señal chica se cancelan entre sí. */
export const vcaLevels = () => ({ input: VCA_LEVEL / VCA_RANGE, output: 1 / VCA_LEVEL });
/** Saturación asimétrica del VCA, sin continua en reposo. Espera la entrada dividida por VCA_RANGE. */
export function vcaCurve(): Float32Array<ArrayBuffer> {
  return waveshaperCurve((x) => softClip(VCA_RANGE * x + VCA_BIAS) - softClip(VCA_BIAS));
}

/** Limitador sin latencia: recto hasta el codo y curvado hacia el techo. Espera la entrada dividida por LIMITER_RANGE. */
export function limiterCurve(): Float32Array<ArrayBuffer> {
  const room = LIMITER_CEILING - LIMITER_KNEE;
  return waveshaperCurve((x) => {
    const level = Math.abs(LIMITER_RANGE * x);
    return Math.sign(x) * (level <= LIMITER_KNEE ? level : LIMITER_KNEE + room * Math.tanh((level - LIMITER_KNEE) / room));
  });
}

const resoRatio = (tone: Tone) => tone.resonance / TONE_CONTROLS.resonance.max;
/** Corte del paso-altos posterior al filtro: sube con la resonancia y adelgaza los graves. */
export const postHpHz = (tone: Tone) => 30 + 220 * resoRatio(tone) ** 2;
/** Ganancia que compensa el volumen que se pierde al subir la resonancia. */
export const resoComp = (tone: Tone) => 1 + 0.35 * resoRatio(tone);

/** Constante de tiempo del glide: a las 4,6 constantes (la perilla Slide) ya recorrió el 99 %. */
export const slideTimeConstant = (tone: Tone) => tone.slide / 1000 / 4.6;

/** El timbre en las unidades de la voz del worklet. La resonancia ya trae ahí su compensación y sus graves. */
export function voiceParams(tone: Tone): VoiceParams {
  const { base, accent } = filterDepths(tone);
  const decay = VOICE_DECAY_S * 4 ** ((tone.decay - 50) / 50);
  return {
    square: tone.waveform === "square", tuning: tone.tuning, cutoff: tone.cutoff, resonance: resoRatio(tone),
    envCents: base,
    accentCents: accent + VOICE_ACCENT_CENTS * (tone.accent / TONE_CONTROLS.accent.max),
    accentGain: noteEnvelope(tone, true).peak - VCA_BASE,
    decay, accentDecay: decay / 2, slideTau: slideTimeConstant(tone),
  };
}

/** Carga la voz en `ctx`; false si no se puede (contexto inseguro, navegador viejo o falla el módulo). */
async function loadWorklet(ctx: BaseAudioContext): Promise<boolean> {
  if (!ctx.audioWorklet || typeof AudioWorkletNode === "undefined") return false;
  try {
    await ctx.audioWorklet.addModule(voiceUrl);
    return true;
  } catch (e) {
    console.warn("No se pudo cargar la voz en AudioWorklet; suenan los nodos nativos.", e);
    return false;
  }
}

function voiceNode(ctx: BaseAudioContext, messages: VoiceMessage[] = []): AudioWorkletNode {
  return new AudioWorkletNode(ctx, VOICE_PROCESSOR, {
    numberOfInputs: 0, outputChannelCount: [1], processorOptions: { messages },
  });
}

/** Lugar en la reproducción: patrón (0–3 = A–D) y paso. */
export interface Position {
  pi: number;
  i: number;
}

/** Posición agendada: fuera de la audición `audition` es null; en ella, `pi` es el casillero de vuelta. */
interface Scheduled extends Position {
  audition: AuditionTarget | null;
}

const NO_AUDITION: AuditionRoute = { active: null, pending: null };

/**
 * Paso que sigue a `i` en el patrón `pi`. Al terminar el loop entra `cue` (el patrón en cola)
 * y, si no hay ninguno, el siguiente de la cadena.
 */
export function nextPosition(chain: readonly Pattern[], pi: number, i: number, cue: number | null = null): Position {
  if (i + 1 < chain[pi]!.length) return { pi, i: i + 1 };
  return { pi: cue ?? (pi + 1) % chain.length, i: 0 };
}

export function driveLevels(amount: number) {
  const gain = driveGain(amount);
  return { input: gain, output: driveCompensation(gain) };
}

export class AcidSynth {
  private ctx: AudioContext | null = null;
  /** Se cumple cuando el grafo está armado: antes hay que esperar la carga del worklet. */
  private ready?: Promise<void>;
  /** Canal hacia la voz del worklet; sin él suenan los nodos nativos. */
  private send: ((message: VoiceMessage) => void) | null = null;
  /** Entrada de lo que sigue a la voz: la saturación del VCA. */
  private voiceInput!: GainNode;
  private osc!: OscillatorNode;
  private filter!: BiquadFilterNode;
  private postHp!: BiquadFilterNode;
  private compensation!: GainNode;
  private vca!: GainNode;
  private filterEnv!: ConstantSourceNode;
  private filterDepth!: GainNode;
  private filterAccentEnv!: ConstantSourceNode;
  private filterAccentDepth!: GainNode;
  private accentEnv!: ConstantSourceNode;
  private accentDepth!: GainNode;
  /** Suma de voz, delay y ritmo: lo que entra al compresor y al volumen. */
  private bus!: GainNode;
  private delay?: DelayNode;
  private delaySend!: GainNode;
  private delayFeedback!: GainNode;
  private delayReturn!: GainNode;
  /** Segundos que el navegador le suma a cada vuelta de la realimentación del delay. */
  private loopExtra = 0;
  /** Caminos paralelos, sin y con compresor y limitador: se cruzan al prender o apagar. */
  private uncompressed!: GainNode;
  private compressed!: GainNode;
  private unlimited!: GainNode;
  private limited!: GainNode;
  private master!: GainNode;
  private output!: GainNode;
  private analyser?: AnalyserNode;
  private drumNoise?: AudioBuffer;
  private drumSources = new Set<AudioScheduledSourceNode>();
  private volume = 70;
  private dry!: GainNode;
  private wet!: GainNode;
  private driveInput!: GainNode;
  private driveLevel!: GainNode;
  private timer: ReturnType<typeof setInterval> | null = null;
  private stepTimers = new Set<ReturnType<typeof setTimeout>>();
  private nextTime = 0;
  /** Comienzo del último paso agendado. */
  private lastTime = 0;
  /** Cierre del gate que dejó agendado ese paso; null si no cierra (silencio, tie o slide). */
  private gateClose: { at: number; release: number } | null = null;
  private tempo = 128;
  /** Próximo paso a agendar. */
  private position: Scheduled = { pi: 0, i: 0, audition: null };
  private route = NO_AUDITION;
  /** Último candidato pedido: con él arranca la próxima reproducción. */
  private desired: AuditionTarget | null = null;
  private returnIndex = 0;
  /** Se avisó un paso de audición y falta avisar que dejó de sonar. */
  private auditionShown = false;
  private cued: number | null = null;
  /** Patrón que está sonando: va atrás de `position` por lo que se agenda por adelantado. */
  private sounding: number | null = null;
  private slideFromPrev = false;
  private tone: Tone = DEFAULT_TONE;
  private startToken = 0;

  /** Patrones A–D vigentes: lo que se edita se escucha en la próxima nota que se agenda. */
  patterns: Pattern[] = [];
  /** Patrón elegido. Sin cadena, durante la reproducción entra cuando termina el loop en curso. */
  selected = 0;
  /** Reproducir la cadena A→B→C→D. */
  chain = false;
  /** Swing (0–0,75) y parte del paso que dura el gate (0,1–1). */
  swing: number = GROOVE_CONTROLS.swing.initial;
  gate: number = GROOVE_CONTROLS.gate.initial;
  rhythm = { kick: false, hats: false };
  /** Paso y patrón que están sonando; (-1, -1) al detenerse. */
  onStep: (i: number, pi: number) => void = () => {};
  /** Paso de la audición que está sonando; (-1, null) cuando deja de sonar. */
  onAuditionStep: (step: number, id: string | null) => void = () => {};

  get bpm(): number {
    return this.tempo;
  }

  /** Sonando, reescala lo que falta del paso en curso: la posición dentro del paso se conserva. */
  set bpm(bpm: number) {
    if (this.ctx && this.playing && bpm !== this.tempo) {
      // Si el último paso agendado todavía no empezó, su comienzo no se mueve.
      const from = Math.max(this.ctx.currentTime, this.lastTime);
      if (this.nextTime > from) this.rescale(from, this.tempo / bpm);
    }
    const changed = bpm !== this.tempo;
    this.tempo = bpm;
    // El delay sigue al tempo, suene o no el secuenciador.
    if (changed && this.ctx && this.delay) {
      this.delay.delayTime.setTargetAtTime(this.loopTime(this.tone), this.ctx.currentTime, 0.015);
    }
  }

  /** Retardo de la línea realimentada: la figura menos lo que el navegador agrega en cada vuelta. */
  private loopTime(tone: Tone): number {
    return delaySeconds(this.tempo, tone.delayDivision) - this.loopExtra;
  }

  /** Mide en este navegador, a la frecuencia de `ctx`, lo que hay que descontarle al delay. */
  private async measureLoop(ctx: BaseAudioContext): Promise<void> {
    this.loopExtra = await measureLoopExtra(ctx.sampleRate) / ctx.sampleRate || 0;
  }

  /** Escala por `ratio` lo que va de `from` al paso siguiente, sin que el reataque pise el cierre del gate. */
  private rescale(from: number, ratio: number): void {
    const scaled = (t: number) => from + (t - from) * ratio;
    let next = scaled(this.nextTime);
    const close = this.gateClose;
    if (close && close.at > from) {
      // El cierre todavía no empezó: se mueve junto con el paso.
      const earliest = Math.max(from, this.lastTime + MIN_OPEN_S);
      next = Math.max(next, earliest + this.gateGap);
      const at = Math.min(Math.max(scaled(close.at), earliest), next - this.gateGap);
      this.closeGate(at, releaseBefore(next - at), close.at);
    } else if (close) {
      // Ya está cerrando: el paso siguiente espera a que termine el release.
      next = Math.max(next, close.at + 4 * close.release);
    }
    this.nextTime = next;
  }

  /** Margen entre el cierre del gate y el paso que sigue: en el worklet entra la caída entera. */
  private get gateGap(): number {
    return this.send ? AMP_RELEASE_S : GATE_GAP_S;
  }

  /** Agenda el cierre del gate; con `replaced`, antes borra el que estaba agendado desde ese instante. */
  private closeGate(at: number, release: number, replaced?: number): void {
    if (this.send) this.send({ type: "close", at, ...(replaced === undefined ? {} : { replaced }) });
    else {
      for (const param of [this.vca.gain, this.accentEnv.offset]) {
        if (replaced !== undefined) param.cancelScheduledValues(replaced);
        param.setTargetAtTime(0, at, release);
      }
    }
    this.gateClose = { at, release };
  }

  /** Con la cadena activa, deja un patrón en cola: entra al terminar el loop y la cadena sigue desde ahí. */
  cue(pi: number | null): void {
    // Elegir el que está sonando, o el que ya tiene agendada la entrada, anula la cola sin repetirlo.
    this.cued = pi === this.sounding || pi === this.position.pi ? null : pi;
  }

  /**
   * Pide escuchar una copia de `target` o, con `null`, volver al patrón `returnIndex` (0–3). Sonando,
   * cambia en el próximo límite de patrón sin decidir; detenido, vale para el próximo `start`.
   * No escribe en `patterns`.
   */
  setAudition(target: AuditionTarget | null, returnIndex: number): void {
    const route = requestAudition(this.route, target, returnIndex);
    this.desired = target && route.pending?.kind === "audition" ? route.pending.target : null;
    this.returnIndex = returnSlot(returnIndex);
    if (this.playing) this.route = route;
  }

  /** Olvida la audición pedida y la que suena: al abrir un proyecto o desmontar, después de `stop`. */
  clearAudition(): void {
    this.desired = null;
    this.dropAudition();
  }

  private dropAudition(): void {
    this.route = NO_AUDITION;
    if (this.position.audition) this.position = { pi: this.returnIndex, i: 0, audition: null };
    this.hideAudition();
  }

  private hideAudition(): void {
    if (!this.auditionShown) return;
    this.auditionShown = false;
    this.onAuditionStep(-1, null);
  }

  /** Patrón de la posición por agendar: la copia en audición o el vigente de A–D. */
  private get scheduledPattern(): Pattern {
    return this.position.audition?.pattern ?? this.patterns[this.position.pi]!;
  }

  setTone(tone: Tone): void {
    const old = this.tone;
    this.tone = tone;
    // Con el grafo todavía sin armar, el timbre entra al armarlo.
    if (this.ctx && this.master && tone !== old) this.applyTone(old);
  }

  private applyTone(previous?: Tone): void {
    const set = (param: AudioParam, value: number, oldValue?: number) => {
      if (!previous) param.value = value;
      else if (value !== oldValue) param.setTargetAtTime(value, this.ctx!.currentTime, 0.015);
    };
    const levels = driveLevels(this.tone.drive);
    const oldLevels = previous && driveLevels(previous.drive);
    const mix = (tone: Tone) => tone.driveEnabled && tone.drive > 0 ? 1 : 0;
    set(this.driveInput.gain, levels.input, oldLevels?.input);
    set(this.driveLevel.gain, levels.output, oldLevels?.output);
    set(this.dry.gain, 1 - mix(this.tone), previous && 1 - mix(previous));
    set(this.wet.gain, mix(this.tone), previous && mix(previous));
    const delay = delayLevels(this.tone);
    const oldDelay = previous && delayLevels(previous);
    set(this.delay!.delayTime, this.loopTime(this.tone), previous && this.loopTime(previous));
    set(this.delaySend.gain, delay.send, oldDelay?.send);
    set(this.delayFeedback.gain, delay.feedback, oldDelay?.feedback);
    set(this.delayReturn.gain, delay.mix, oldDelay?.mix);
    const comp = (tone: Tone) => Number(tone.compEnabled);
    for (const [off, on] of [[this.uncompressed, this.compressed], [this.unlimited, this.limited]] as const) {
      set(off.gain, 1 - comp(this.tone), previous && 1 - comp(previous));
      set(on.gain, comp(this.tone), previous && comp(previous));
    }
    if (this.send) {
      this.send({ type: "params", params: voiceParams(this.tone) });
      return;
    }
    this.osc.type = this.tone.waveform === "square" ? "square" : "sawtooth";
    set(this.filter.frequency, this.tone.cutoff, previous?.cutoff);
    set(this.filter.Q, this.tone.resonance, previous?.resonance);
    set(this.postHp.frequency, postHpHz(this.tone), previous && postHpHz(previous));
    set(this.compensation.gain, resoComp(this.tone), previous && resoComp(previous));
    const oldDepths = previous && filterDepths(previous);
    const accent = (tone: Tone) => noteEnvelope(tone, true).peak - noteEnvelope(tone, false).peak;
    set(this.filterDepth.gain, filterDepths(this.tone).base, oldDepths?.base);
    set(this.filterAccentDepth.gain, filterDepths(this.tone).accent, oldDepths?.accent);
    set(this.accentDepth.gain, accent(this.tone), previous && accent(previous));
  }

  private ensure(): AudioContext {
    if (this.ctx) return this.ctx;
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.ready = Promise.all([loadWorklet(ctx), this.measureLoop(ctx)]).then(([loaded]) => this.connectLive(ctx, loaded));
    return ctx;
  }

  private connectLive(ctx: AudioContext, worklet: boolean): void {
    let node: AudioWorkletNode | undefined;
    if (worklet) {
      try {
        node = voiceNode(ctx);
        const { port } = node;
        this.send = (message) => port.postMessage(message);
      } catch (e) {
        console.warn("No se pudo crear la voz en AudioWorklet; suenan los nodos nativos.", e);
      }
    }
    this.buildGraph(ctx);
    node?.connect(this.voiceInput);
  }

  /**
   * Arma sobre `ctx`, en vivo u offline, lo que sigue a la voz, con el timbre y el volumen vigentes.
   * Sin `send` arma también la voz nativa; con él, la del worklet se conecta aparte a `voiceInput`.
   */
  private buildGraph(ctx: BaseAudioContext): void {
    const out = ctx.createGain();
    out.gain.value = 0.35;
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    this.driveInput = ctx.createGain();
    this.driveLevel = ctx.createGain();
    const shaper = ctx.createWaveShaper();
    shaper.curve = driveCurve();
    shaper.oversample = "2x";
    this.voiceInput = ctx.createGain();
    this.voiceInput.gain.value = vcaLevels().input;
    const vcaOutput = ctx.createGain();
    vcaOutput.gain.value = vcaLevels().output;
    const vcaShaper = ctx.createWaveShaper();
    vcaShaper.curve = vcaCurve();
    vcaShaper.oversample = "2x";
    this.voiceInput.connect(vcaShaper).connect(vcaOutput);
    if (this.send) vcaOutput.connect(out);
    else this.buildNativeVoice(ctx, vcaOutput, out);
    this.bus = ctx.createGain();
    out.connect(this.dry).connect(this.bus);
    out.connect(this.driveInput).connect(shaper).connect(this.driveLevel).connect(this.wet).connect(this.bus);
    this.buildDelay(ctx, [this.dry, this.wet]);
    this.buildOutput(ctx);
    this.applyTone();
    if (!this.send) this.osc.start();
  }

  /**
   * Delay de envío: toma la voz después del Drive y vuelve a la mezcla; el bombo y los hats no pasan.
   * La línea realimentada es más corta que la figura en `loopExtra`; la salida pasa por un retardo fijo
   * de ese largo, fuera del ciclo. Así la repetición k cae en k figuras, la primera incluida.
   */
  private buildDelay(ctx: BaseAudioContext, sources: AudioNode[]): void {
    this.delay = ctx.createDelay(DELAY_MAX_S);
    this.delaySend = ctx.createGain();
    this.delayFeedback = ctx.createGain();
    this.delayReturn = ctx.createGain();
    const align = ctx.createDelay(DELAY_MAX_S);
    align.delayTime.value = this.loopExtra;
    const filter = (type: BiquadFilterType, frequency: number) => {
      const node = ctx.createBiquadFilter();
      node.type = type;
      node.frequency.value = frequency;
      node.Q.value = FLAT_Q_DB; // Sin pico: la realimentación nunca gana nivel.
      return node;
    };
    for (const source of sources) source.connect(this.delaySend);
    this.delaySend.connect(this.delay).connect(align).connect(this.delayReturn).connect(this.bus);
    this.delay.connect(filter("highpass", DELAY_HP_HZ)).connect(filter("lowpass", DELAY_LP_HZ))
      .connect(this.delayFeedback).connect(this.delay);
  }

  /**
   * Compresor → volumen → limitador. Apagado, la mezcla va derecho por el volumen y el audio no cambia.
   * El volumen va después del compresor: moverlo no cambia cuánto comprime.
   */
  private buildOutput(ctx: BaseAudioContext): void {
    const compressor = ctx.createDynamicsCompressor();
    for (const [key, value] of Object.entries(COMPRESSOR)) compressor[key as keyof typeof COMPRESSOR].value = value;
    const limiterInput = ctx.createGain();
    limiterInput.gain.value = 1 / LIMITER_RANGE;
    const limiter = ctx.createWaveShaper();
    limiter.curve = limiterCurve();
    this.uncompressed = ctx.createGain();
    this.compressed = ctx.createGain();
    this.unlimited = ctx.createGain();
    this.limited = ctx.createGain();
    this.master = ctx.createGain();
    this.master.gain.value = volumeGain(this.volume);
    this.output = ctx.createGain();
    this.bus.connect(this.uncompressed).connect(this.master);
    this.bus.connect(compressor).connect(this.compressed).connect(this.master);
    this.master.connect(this.unlimited).connect(this.output);
    this.master.connect(limiterInput).connect(limiter).connect(this.limited).connect(this.output);
    this.output.connect(ctx.destination);
  }

  /** La voz de respaldo, con nodos nativos: entra a `voiceInput` y sale de la saturación hacia `out`. */
  private buildNativeVoice(ctx: BaseAudioContext, saturated: AudioNode, out: AudioNode): void {
    this.osc = ctx.createOscillator();
    this.filter = ctx.createBiquadFilter();
    this.filter.type = "lowpass";
    const highpass = () => {
      const node = ctx.createBiquadFilter();
      node.type = "highpass";
      node.Q.value = FLAT_Q_DB;
      return node;
    };
    const preHp = highpass();
    preHp.frequency.value = PRE_HP_HZ;
    this.postHp = highpass();
    this.vca = ctx.createGain();
    this.vca.gain.value = 0;

    // Dos envolventes iguales: la base y el extra del acento, cada una con su profundidad,
    // así Cutoff y Envelope se pueden mover durante una nota sin pasar el techo.
    const filterEnvelope = () => {
      const env = ctx.createConstantSource();
      env.offset.value = 0;
      const depth = ctx.createGain();
      env.connect(depth).connect(this.filter.detune);
      env.start();
      return [env, depth] as const;
    };
    [this.filterEnv, this.filterDepth] = filterEnvelope();
    [this.filterAccentEnv, this.filterAccentDepth] = filterEnvelope();

    for (const rate of DRIFT_HZ) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = rate;
      for (const [param, cents] of [[this.osc.detune, DRIFT_PITCH_CENTS], [this.filter.detune, DRIFT_FILTER_CENTS]] as const) {
        const depth = ctx.createGain();
        depth.gain.value = cents / DRIFT_HZ.length;
        lfo.connect(depth).connect(param);
      }
      lfo.start();
    }

    this.accentEnv = ctx.createConstantSource();
    this.accentEnv.offset.value = 0;
    this.accentDepth = ctx.createGain();
    this.accentEnv.connect(this.accentDepth).connect(this.vca.gain);
    this.accentEnv.start();

    this.compensation = ctx.createGain();
    this.osc.connect(preHp).connect(this.filter).connect(this.postHp).connect(this.vca).connect(this.voiceInput);
    saturated.connect(this.compensation).connect(out);
  }

  get scope(): AnalyserNode | undefined {
    if (!this.ctx || !this.master) return;
    if (!this.analyser) {
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.output.connect(this.analyser);
    }
    return this.analyser;
  }

  private scheduleDrum(ctx: BaseAudioContext, kind: "kick" | "hats", at: number): void {
    const envelope = ctx.createGain();
    envelope.connect(this.bus);
    const end = at + (kind === "kick" ? 0.34 : 0.07);
    let source: AudioScheduledSourceNode;
    if (kind === "kick") {
      const osc = ctx.createOscillator();
      osc.frequency.setValueAtTime(150, at);
      osc.frequency.exponentialRampToValueAtTime(42, at + 0.12);
      envelope.gain.setValueAtTime(0.001, at);
      envelope.gain.exponentialRampToValueAtTime(0.48, at + 0.003);
      osc.connect(envelope);
      source = osc;
    } else {
      if (!this.drumNoise) {
        this.drumNoise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.08), ctx.sampleRate);
        const data = this.drumNoise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      const noise = ctx.createBufferSource();
      noise.buffer = this.drumNoise;
      const filter = ctx.createBiquadFilter();
      filter.type = "highpass";
      filter.frequency.value = 7200;
      noise.connect(filter).connect(envelope);
      envelope.gain.setValueAtTime(0.16, at);
      source = noise;
    }
    envelope.gain.exponentialRampToValueAtTime(0.001, end);
    source.onended = () => {
      this.drumSources.delete(source);
      source.disconnect();
      envelope.disconnect();
    };
    this.drumSources.add(source);
    source.start(at);
    source.stop(end + 0.004);
  }

  /** Volumen de escucha 0–100 (preferencia local, no forma parte del proyecto). */
  setVolume(volume: number): void {
    this.volume = volume;
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(volumeGain(volume), this.ctx.currentTime, 0.015);
  }

  /** Hace sonar un paso suelto mientras se edita, solo con el secuenciador detenido. */
  preview(step: Step): void {
    if (this.playing || step.gate === "off") return;
    const ctx = this.ensure();
    void ctx.resume();
    const note = { ...step, gate: "on" as const, slide: false };
    const play = () => {
      if (this.playing) return;
      this.slideFromPrev = false;
      this.schedule(note, { ...note, gate: "off" }, ctx.currentTime + 0.01, 0.16);
      this.slideFromPrev = false;
    };
    // El primer toque llega antes de que esté armado el grafo.
    if (this.master) play();
    else void this.ready?.then(play);
  }

  get playing(): boolean {
    return this.timer !== null;
  }

  /** Debe llamarse desde un gesto del usuario (Android bloquea el audio hasta un tap). */
  async start(): Promise<void> {
    this.stop();
    const token = this.startToken;
    const ctx = this.ensure();
    // `resume` se pide ya, dentro del gesto; la carga de la voz puede tardar más.
    const resumed = ctx.resume();
    await this.ready;
    await resumed;
    if (this.startToken !== token) return;
    const audition = this.desired;
    this.route = { active: audition, pending: null };
    this.position = { pi: audition ? this.returnIndex : this.chain ? 0 : this.selected, i: 0, audition };
    this.cued = null;
    this.sounding = audition ? null : this.position.pi;
    this.slideFromPrev = false;
    this.nextTime = ctx.currentTime + 0.05;
    this.timer = setInterval(() => this.tick(), LOOKAHEAD_MS);
    this.tick();
  }

  stop(): void {
    this.startToken++;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.cued = null;
    this.sounding = null;
    for (const timer of this.stepTimers) clearTimeout(timer);
    this.stepTimers.clear();
    this.dropAudition();
    for (const drum of this.drumSources) drum.stop();
    this.drumSources.clear();
    // El worklet descarta las notas que ya tenía agendadas.
    if (this.send) this.send({ type: "stop" });
    else if (this.ctx && this.vca) {
      const t = this.ctx.currentTime;
      for (const gain of [this.vca.gain, this.accentEnv.offset]) {
        gain.cancelScheduledValues(t);
        gain.setTargetAtTime(0, t, 0.01);
      }
    }
    this.onStep(-1, -1);
  }

  /** Devuelve el paso que toca agendar, con su duración, y deja la posición en el que le sigue. */
  private advance() {
    const cue = () => this.chain ? this.cued : this.selected;
    let { pi, i } = this.position;
    const { audition } = this.position;
    // Las copias en audición no se acortan.
    if (!audition && i >= this.patterns[pi]!.length) {
      // LEN se acortó sonando y el loop ya terminó: si toca cambiar de patrón, entra ahora.
      const { length } = this.patterns[pi]!;
      const after = nextPosition(this.patterns, pi, length - 1, cue());
      if (after.pi === pi) i %= length; // Sigue el mismo: se conserva la fase.
      else {
        ({ pi, i } = after);
        this.cued = null;
      }
    }
    const pattern = audition?.pattern ?? this.patterns[pi]!;
    if (i + 1 < pattern.length) this.position = { pi, i: i + 1, audition };
    else {
      // Límite de patrón: acá se decide la ruta, y lo ya decidido no se reescribe.
      const normalNext = audition ? pi : nextPosition(this.patterns, pi, i, cue()).pi;
      const { route, choice } = atPatternBoundary(this.route, normalNext);
      this.route = route;
      this.cued = null;
      this.position = choice.kind === "normal"
        ? { pi: choice.pi, i: 0, audition: null }
        : { pi: this.returnIndex, i: 0, audition: choice.target };
    }
    const swing = pairSwing(this.swing, i, pattern.length);
    const id = audition?.id ?? null;
    return { pi, i, id, step: pattern.steps[i]!, dur: stepLength(this.bpm, pattern.triplet, swing, i) };
  }

  private tick(): void {
    const ctx = this.ctx;
    if (!ctx || !this.patterns.length) return;
    // Atraso tolerado: un paso sin swing.
    const late = () => stepLength(this.bpm, this.scheduledPattern.triplet, 0, 0);
    if (this.nextTime < ctx.currentTime - late()) {
      // Al volver de una pestaña suspendida, saltar ataques vencidos sin dispararlos de golpe.
      // Se recorren uno por uno: cada patrón de la cadena puede tener otro largo y otra duración de paso.
      while (this.nextTime < ctx.currentTime) this.nextTime += this.advance().dur;
      this.slideFromPrev = false;
    }
    while (this.nextTime < ctx.currentTime + SCHEDULE_AHEAD_S) {
      const at = Math.max(this.nextTime, ctx.currentTime);
      const { pi, i, id, dur } = this.playNext(ctx, at);
      const indicate = () => {
        this.stepTimers.delete(timer);
        if (ctx.currentTime < at) {
          timer = setTimeout(indicate, Math.max(4, (at - ctx.currentTime) * 1000));
          this.stepTimers.add(timer);
        } else if (id !== null) {
          this.sounding = null;
          this.auditionShown = true;
          this.onAuditionStep(i, id);
        } else {
          this.hideAudition();
          this.sounding = pi;
          this.onStep(i, pi);
        }
      };
      let timer = setTimeout(indicate, (at - ctx.currentTime) * 1000);
      this.stepTimers.add(timer);
      this.nextTime += dur;
    }
  }

  /** Agenda en `at` el paso que toca, con su ritmo: lo comparten la reproducción en vivo y el render. */
  private playNext(ctx: BaseAudioContext, at: number) {
    const { pi, i, id, step, dur } = this.advance();
    this.lastTime = at;
    // El paso que sigue puede ser el primero de otro patrón: slide y tie cruzan el cambio.
    this.schedule(step, this.scheduledPattern.steps[this.position.i]!, at, dur);
    if (this.rhythm.kick && i % 4 === 0) this.scheduleDrum(ctx, "kick", at);
    if (this.rhythm.hats && i % 4 === 2) this.scheduleDrum(ctx, "hats", at);
    return { pi, i, id, dur };
  }

  /**
   * Genera el audio de `loops` vueltas de `patterns`, en fila, con el Swing, el Gate, el volumen y el
   * ritmo de la escucha, más la cola del delay. Usa un sinte aparte: no toca la reproducción en curso.
   */
  async renderOffline(patterns: readonly Pattern[], bpm: number, tone: Tone, loops: number): Promise<AudioBuffer> {
    // Los ajustes de escucha se copian antes de esperar nada.
    const take = new AcidSynth();
    Object.assign(take, { patterns, chain: true, swing: this.swing, gate: this.gate, rhythm: { ...this.rhythm } });
    take.bpm = bpm;
    take.setTone(tone);
    take.setVolume(this.volume);
    // Con compresor el audio sale atrasado: se renderiza de más y se recorta el comienzo.
    const latency = tone.compEnabled ? Math.floor(COMPRESSOR_LATENCY_S * RENDER_RATE) : 0;
    const frames = Math.ceil((loopsDuration(patterns, bpm, loops) + renderTail(tone, bpm)) * RENDER_RATE) + latency;
    const ctx = new OfflineAudioContext(1, frames, RENDER_RATE);
    // Offline no hay cómo asegurar que un `postMessage` llegue antes de la primera muestra:
    // los mensajes se juntan y van con el nodo al crearlo.
    const messages: VoiceMessage[] = [];
    const [worklet] = await Promise.all([loadWorklet(ctx), take.measureLoop(ctx)]);
    if (worklet) take.send = (message) => messages.push(message);
    take.buildGraph(ctx);
    const steps = loops * patterns.reduce((total, p) => total + p.length, 0);
    let at = 0;
    for (let n = 0; n < steps; n++) at += take.playNext(ctx, at).dur;
    // Un tie o un slide hacia la vuelta que ya no viene dejaría la nota abierta durante la cola.
    if (!take.gateClose) take.closeGate(at, RELEASE_S);
    if (worklet) voiceNode(ctx, messages).connect(take.voiceInput);
    const audio = await ctx.startRendering();
    if (!latency) return audio;
    const trimmed = ctx.createBuffer(1, frames - latency, RENDER_RATE);
    trimmed.copyToChannel(audio.getChannelData(0).subarray(latency), 0);
    return trimmed;
  }

  private schedule(step: Step, next: Step, t: number, dur: number): void {
    this.gateClose = null;

    if (step.gate === "off") {
      this.slideFromPrev = false;
      if (this.send) this.send({ type: "event", event: { t, note: null, accent: false, slide: false, gateOff: t } });
      else {
        this.vca.gain.setTargetAtTime(0, t, 0.005);
        this.accentEnv.offset.setTargetAtTime(0, t, 0.005);
      }
      return;
    }
    const slid = this.slideFromPrev;
    if (step.gate === "on") this.slideFromPrev = step.slide && next.gate !== "off";
    // Tie y slide sostienen el gate; si no, se cierra según la duración elegida.
    const held = next.gate === "tie" || (this.slideFromPrev && next.gate === "on");
    const open = Math.min(Math.max(dur * this.gate, MIN_OPEN_S), dur - this.gateGap);
    const release = releaseBefore(dur - open);
    if (this.send) {
      const note = step.gate === "on" ? midiOf(step) : null;
      // Con la compatibilidad vieja de Accent, la nota a la que se llega deslizando no cambia el acento.
      const accent = note !== null && step.accent && !(slid && this.tone.legacySlideAccent);
      this.send({ type: "event", event: { t, note, accent, slide: slid, gateOff: held ? null : t + open } });
      if (!held) this.gateClose = { at: t + open, release };
      return;
    }
    if (step.gate === "on") this.playNative(step, slid, t);
    if (!held) this.closeGate(t + open, release);
  }

  /** La nota en los nodos nativos; con `slid`, llega deslizando desde la anterior. */
  private playNative(step: Step, slid: boolean, t: number): void {
    const g = this.vca.gain;
    const accent = this.accentEnv.offset;
    const freq = hz(midiOf(step) + this.tone.tuning);
    if (slid) {
      // Slide 303: sin reataque, glide hacia la nota nueva.
      this.osc.frequency.setTargetAtTime(freq, t, slideTimeConstant(this.tone));
      if (!this.tone.legacySlideAccent) accent.setTargetAtTime(Number(step.accent), t, 0.008);
      return;
    }
    this.osc.frequency.setValueAtTime(freq, t);
    for (const [param, peak] of [[g, VCA_BASE], [accent, Number(step.accent)]] as const) {
      param.cancelScheduledValues(t);
      param.setValueAtTime(0, t);
      param.linearRampToValueAtTime(peak, t + ATTACK_S);
    }
    const { decay } = noteEnvelope(this.tone, step.accent);
    for (const [param, peak] of [[this.filterEnv.offset, 1], [this.filterAccentEnv.offset, Number(step.accent)]] as const) {
      param.cancelScheduledValues(t);
      param.setValueAtTime(peak, t);
      param.setTargetAtTime(0, t + 0.005, decay);
    }
  }
}
