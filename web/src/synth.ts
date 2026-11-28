// Preview Web Audio estilo 303: saw o cuadrada → paso-altos → lowpass resonante → paso-altos → VCA → saturación.
// Scheduler con look-ahead ("A Tale of Two Clocks"): el timer solo agenda; el reloj es AudioContext.
// El render a archivo usa el mismo grafo y el mismo agendado sobre un OfflineAudioContext.

import { semitone, type Pattern, type Step } from "./domain";

import { DEFAULT_TONE, GROOVE_CONTROLS, TONE_CONTROLS, type Tone } from "./project";

const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD_S = 0.1;
/** Techo del barrido del filtro: cutoff más envolvente no pasa de acá. */
const FILTER_CEILING_HZ = 8000;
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
/** Cola del render después del último paso: entran el release del gate y el bombo, que dura 0,34 s. */
export const RENDER_TAIL_S = 0.5;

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
    peak: accented ? 0.55 + 0.35 * (tone.accent / 50) : 0.55,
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

const resoRatio = (tone: Tone) => tone.resonance / TONE_CONTROLS.resonance.max;
/** Corte del paso-altos posterior al filtro: sube con la resonancia y adelgaza los graves. */
export const postHpHz = (tone: Tone) => 30 + 220 * resoRatio(tone) ** 2;
/** Ganancia que compensa el volumen que se pierde al subir la resonancia. */
export const resoComp = (tone: Tone) => 1 + 0.35 * resoRatio(tone);

/** Constante de tiempo del glide: a las 4,6 constantes (la perilla Slide) ya recorrió el 99 %. */
export const slideTimeConstant = (tone: Tone) => tone.slide / 1000 / 4.6;

/** Lugar en la reproducción: patrón (0–3 = A–D) y paso. */
export interface Position {
  pi: number;
  i: number;
}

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
  private master!: GainNode;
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
  private position: Position = { pi: 0, i: 0 };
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
    this.tempo = bpm;
  }

  /** Escala por `ratio` lo que va de `from` al paso siguiente, sin que el reataque pise el cierre del gate. */
  private rescale(from: number, ratio: number): void {
    const scaled = (t: number) => from + (t - from) * ratio;
    let next = scaled(this.nextTime);
    const close = this.gateClose;
    if (close && close.at > from) {
      // El cierre todavía no empezó: se mueve junto con el paso.
      const earliest = Math.max(from, this.lastTime + MIN_OPEN_S);
      next = Math.max(next, earliest + GATE_GAP_S);
      const at = Math.min(Math.max(scaled(close.at), earliest), next - GATE_GAP_S);
      this.closeGate(at, releaseBefore(next - at), close.at);
    } else if (close) {
      // Ya está cerrando: el paso siguiente espera a que termine el release.
      next = Math.max(next, close.at + 4 * close.release);
    }
    this.nextTime = next;
  }

  /** Agenda el cierre del gate; con `replaced`, antes borra el que estaba agendado desde ese instante. */
  private closeGate(at: number, release: number, replaced?: number): void {
    for (const param of [this.vca.gain, this.accentEnv.offset]) {
      if (replaced !== undefined) param.cancelScheduledValues(replaced);
      param.setTargetAtTime(0, at, release);
    }
    this.gateClose = { at, release };
  }

  /** Con la cadena activa, deja un patrón en cola: entra al terminar el loop y la cadena sigue desde ahí. */
  cue(pi: number | null): void {
    // Elegir el que está sonando, o el que ya tiene agendada la entrada, anula la cola sin repetirlo.
    this.cued = pi === this.sounding || pi === this.position.pi ? null : pi;
  }

  setTone(tone: Tone): void {
    const old = this.tone;
    this.tone = tone;
    if (this.ctx && tone !== old) this.applyTone(old);
  }

  private applyTone(previous?: Tone): void {
    const set = (param: AudioParam, value: number, oldValue?: number) => {
      if (!previous) param.value = value;
      else if (value !== oldValue) param.setTargetAtTime(value, this.ctx!.currentTime, 0.015);
    };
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
    const levels = driveLevels(this.tone.drive);
    const oldLevels = previous && driveLevels(previous.drive);
    const mix = (tone: Tone) => tone.driveEnabled && tone.drive > 0 ? 1 : 0;
    set(this.driveInput.gain, levels.input, oldLevels?.input);
    set(this.driveLevel.gain, levels.output, oldLevels?.output);
    set(this.dry.gain, 1 - mix(this.tone), previous && 1 - mix(previous));
    set(this.wet.gain, mix(this.tone), previous && mix(previous));
  }

  private ensure(): AudioContext {
    if (this.ctx) return this.ctx;
    const ctx = new AudioContext();
    this.buildGraph(ctx);
    this.ctx = ctx;
    return ctx;
  }

  /** Arma la voz sobre `ctx`, en vivo u offline, con el timbre y el volumen vigentes. */
  private buildGraph(ctx: BaseAudioContext): void {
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

    const out = ctx.createGain();
    out.gain.value = 0.35;
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    this.driveInput = ctx.createGain();
    this.driveLevel = ctx.createGain();
    const shaper = ctx.createWaveShaper();
    shaper.curve = driveCurve();
    shaper.oversample = "2x";
    const vcaInput = ctx.createGain();
    vcaInput.gain.value = vcaLevels().input;
    const vcaOutput = ctx.createGain();
    vcaOutput.gain.value = vcaLevels().output;
    const vcaShaper = ctx.createWaveShaper();
    vcaShaper.curve = vcaCurve();
    vcaShaper.oversample = "2x";
    this.compensation = ctx.createGain();
    this.osc.connect(preHp).connect(this.filter).connect(this.postHp).connect(this.vca)
      .connect(vcaInput).connect(vcaShaper).connect(vcaOutput)
      .connect(this.compensation).connect(out);
    this.master = ctx.createGain();
    this.master.gain.value = volumeGain(this.volume);
    out.connect(this.dry).connect(this.master);
    out.connect(this.driveInput).connect(shaper).connect(this.driveLevel).connect(this.wet).connect(this.master);
    this.master.connect(ctx.destination);
    this.applyTone();
    this.osc.start();
  }

  get scope(): AnalyserNode | undefined {
    if (!this.ctx) return;
    if (!this.analyser) {
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.master.connect(this.analyser);
    }
    return this.analyser;
  }

  private scheduleDrum(ctx: BaseAudioContext, kind: "kick" | "hats", at: number): void {
    const envelope = ctx.createGain();
    envelope.connect(this.master);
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
    if (this.ctx) this.master.gain.setTargetAtTime(volumeGain(volume), this.ctx.currentTime, 0.015);
  }

  /** Hace sonar un paso suelto mientras se edita, solo con el secuenciador detenido. */
  preview(step: Step): void {
    if (this.playing || step.gate === "off") return;
    const ctx = this.ensure();
    void ctx.resume();
    const note = { ...step, gate: "on" as const, slide: false };
    this.slideFromPrev = false;
    this.schedule(note, { ...note, gate: "off" }, ctx.currentTime + 0.01, 0.16);
    this.slideFromPrev = false;
  }

  get playing(): boolean {
    return this.timer !== null;
  }

  /** Debe llamarse desde un gesto del usuario (Android bloquea el audio hasta un tap). */
  async start(): Promise<void> {
    this.stop();
    const token = this.startToken;
    const ctx = this.ensure();
    await ctx.resume();
    if (this.startToken !== token) return;
    this.position = { pi: this.chain ? 0 : this.selected, i: 0 };
    this.cued = null;
    this.sounding = this.position.pi;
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
    for (const drum of this.drumSources) drum.stop();
    this.drumSources.clear();
    if (this.ctx) {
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
    const { length } = this.patterns[pi]!;
    if (i >= length) {
      // LEN se acortó sonando y el loop ya terminó: si toca cambiar de patrón, entra ahora.
      const after = nextPosition(this.patterns, pi, length - 1, cue());
      if (after.pi === pi) i %= length; // Sigue el mismo: se conserva la fase.
      else {
        ({ pi, i } = after);
        this.cued = null;
      }
    }
    const pattern = this.patterns[pi]!;
    const next = nextPosition(this.patterns, pi, i, cue());
    if (next.i === 0) this.cued = null;
    this.position = next;
    const swing = pairSwing(this.swing, i, pattern.length);
    return { pi, i, step: pattern.steps[i]!, dur: stepLength(this.bpm, pattern.triplet, swing, i) };
  }

  private tick(): void {
    const ctx = this.ctx;
    if (!ctx || !this.patterns.length) return;
    // Atraso tolerado: un paso sin swing.
    const late = () => stepLength(this.bpm, this.patterns[this.position.pi]!.triplet, 0, 0);
    if (this.nextTime < ctx.currentTime - late()) {
      // Al volver de una pestaña suspendida, saltar ataques vencidos sin dispararlos de golpe.
      // Se recorren uno por uno: cada patrón de la cadena puede tener otro largo y otra duración de paso.
      while (this.nextTime < ctx.currentTime) this.nextTime += this.advance().dur;
      this.slideFromPrev = false;
    }
    while (this.nextTime < ctx.currentTime + SCHEDULE_AHEAD_S) {
      const at = Math.max(this.nextTime, ctx.currentTime);
      const { pi, i, dur } = this.playNext(ctx, at);
      const indicate = () => {
        this.stepTimers.delete(timer);
        if (ctx.currentTime < at) {
          timer = setTimeout(indicate, Math.max(4, (at - ctx.currentTime) * 1000));
          this.stepTimers.add(timer);
        } else {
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
    const { pi, i, step, dur } = this.advance();
    this.lastTime = at;
    // El paso que sigue puede ser el primero de otro patrón: slide y tie cruzan el cambio.
    this.schedule(step, this.patterns[this.position.pi]!.steps[this.position.i]!, at, dur);
    if (this.rhythm.kick && i % 4 === 0) this.scheduleDrum(ctx, "kick", at);
    if (this.rhythm.hats && i % 4 === 2) this.scheduleDrum(ctx, "hats", at);
    return { pi, i, dur };
  }

  /**
   * Genera el audio de `loops` vueltas de `patterns`, en fila, con el Swing, el Gate, el volumen y el
   * ritmo de la escucha. Usa un sinte aparte: no toca la reproducción en curso.
   */
  renderOffline(patterns: readonly Pattern[], bpm: number, tone: Tone, loops: number): Promise<AudioBuffer> {
    const take = new AcidSynth();
    Object.assign(take, { patterns, chain: true, swing: this.swing, gate: this.gate, rhythm: this.rhythm });
    take.bpm = bpm;
    take.setTone(tone);
    take.setVolume(this.volume);
    const frames = Math.ceil((loopsDuration(patterns, bpm, loops) + RENDER_TAIL_S) * RENDER_RATE);
    const ctx = new OfflineAudioContext(1, frames, RENDER_RATE);
    take.buildGraph(ctx);
    const steps = loops * patterns.reduce((total, p) => total + p.length, 0);
    let at = 0;
    for (let n = 0; n < steps; n++) at += take.playNext(ctx, at).dur;
    // Un tie o un slide hacia la vuelta que ya no viene dejaría la nota abierta durante la cola.
    if (!take.gateClose) take.closeGate(at, RELEASE_S);
    return ctx.startRendering();
  }

  private schedule(step: Step, next: Step, t: number, dur: number): void {
    const g = this.vca.gain;
    const accent = this.accentEnv.offset;
    this.gateClose = null;

    if (step.gate === "off") {
      g.setTargetAtTime(0, t, 0.005);
      accent.setTargetAtTime(0, t, 0.005);
      this.slideFromPrev = false;
      return;
    }
    if (step.gate === "on") {
      const freq = hz(midiOf(step) + this.tone.tuning);
      if (this.slideFromPrev) {
        // Slide 303: sin reataque, glide hacia la nota nueva.
        this.osc.frequency.setTargetAtTime(freq, t, slideTimeConstant(this.tone));
        if (!this.tone.legacySlideAccent) accent.setTargetAtTime(Number(step.accent), t, 0.008);
      } else {
        this.osc.frequency.setValueAtTime(freq, t);
        for (const [param, peak] of [[g, 0.55], [accent, Number(step.accent)]] as const) {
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
      this.slideFromPrev = step.slide && next.gate !== "off";
    }
    // Tie y slide sostienen el gate; si no, se cierra según la duración elegida.
    const held = next.gate === "tie" || (this.slideFromPrev && next.gate === "on");
    if (!held) {
      const open = Math.min(Math.max(dur * this.gate, MIN_OPEN_S), dur - GATE_GAP_S);
      this.closeGate(t + open, releaseBefore(dur - open));
    }
  }
}
