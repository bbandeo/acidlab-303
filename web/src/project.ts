import { NOTES, parseBank, type Bank } from "./domain";
import { generate, SCALES, STYLES, type GenerateOptions } from "./generator";

export const DEFAULT_GENERATOR: GenerateOptions = {
  tonic: "A", scale: "menor-natural", style: "acid-techno", density: 0.7, seed: 0,
};

export const TONE_CONTROLS = {
  tuning: { label: "Tuning", min: -12, max: 12, step: 1, unit: "st" },
  cutoff: { label: "Cutoff", min: 150, max: 2000, step: 10, unit: "Hz" },
  resonance: { label: "Resonance", min: 0, max: 30, step: 1, unit: "dB" },
  envelope: { label: "Envelope", min: 0, max: 100, step: 1, unit: "%" },
  decay: { label: "Decay", min: 0, max: 100, step: 1, unit: "%" },
  accent: { label: "Accent", min: 0, max: 100, step: 1, unit: "%" },
  slide: { label: "Slide", min: 20, max: 200, step: 5, unit: "ms" },
  drive: { label: "Drive", min: 0, max: 100, step: 1, unit: "%" },
  delayMix: { label: "Mezcla del delay", min: 0, max: 100, step: 5, unit: "%" },
  delayFeedback: { label: "Repeticiones del delay", min: 0, max: 80, step: 5, unit: "%" },
};

export type ToneKey = keyof typeof TONE_CONTROLS;
export const WAVEFORMS = ["saw", "square"] as const;
export type Waveform = (typeof WAVEFORMS)[number];
/** Tiempos del delay, en figuras: 3/16 es la corchea con puntillo y 1/8T, la de tresillo. */
export const DELAY_DIVISIONS = ["1/16", "1/8T", "1/8", "3/16", "1/4"] as const;
export type DelayDivision = (typeof DELAY_DIVISIONS)[number];
export type Tone = Record<ToneKey, number> & {
  waveform: Waveform; driveEnabled: boolean; delayDivision: DelayDivision;
  delayEnabled: boolean; compEnabled: boolean; legacySlideAccent?: true;
};
export const DEFAULT_TONE: Tone = {
  tuning: 0, cutoff: 500, resonance: 12, envelope: 50, decay: 50, accent: 50, slide: 60, drive: 0,
  waveform: "saw", driveEnabled: false,
  delayMix: 35, delayFeedback: 40, delayDivision: "3/16", delayEnabled: false, compEnabled: false,
};

/** Swing y duración del gate: ajustes de escucha (y el swing, del .mid). No viajan en .seq ni SysEx. */
export const GROOVE_CONTROLS = {
  swing: { label: "Swing", min: 0, max: 0.75, step: 0.05, initial: 0 },
  gate: { label: "Gate", min: 0.1, max: 1, step: 0.05, initial: 0.55 },
};
export type GrooveKey = keyof typeof GROOVE_CONTROLS;

export const BPM_RANGE = { min: 80, max: 160 };
/** Intervalos que promedia el tap tempo. */
const TAP_INTERVALS = 4;
/** Pausa a partir de la cual un toque empieza una cuenta nueva. */
const TAP_RESET_MS = 2000;

/** Suma un toque (en ms) a la cuenta y conserva los que entran en el promedio. */
export function addTap(taps: readonly number[], now: number): number[] {
  const last = taps.at(-1);
  if (last === undefined || now - last > TAP_RESET_MS) return [now];
  return [...taps, now].slice(-(TAP_INTERVALS + 1));
}

/** Tempo que marcan los toques, dentro del rango válido; null si todavía hay uno solo. */
export function tapBpm(taps: readonly number[]): number | null {
  if (taps.length < 2) return null;
  const interval = (taps.at(-1)! - taps[0]!) / (taps.length - 1);
  return Math.min(BPM_RANGE.max, Math.max(BPM_RANGE.min, Math.round(60_000 / interval)));
}

/** Timbre con un control cambiado; el mismo objeto si el valor ya era ese. */
export function previewTone(tone: Tone, control: ToneKey, value: number): Tone {
  if (tone[control] === value) return tone;
  const next = { ...tone, [control]: value };
  if (control === "accent") delete next.legacySlideAccent;
  return next;
}

export interface Project {
  format: "acidlab-303";
  version: 1;
  id: string;
  bank: Bank;
  generator: GenerateOptions;
  bpm: number;
  swing: number;
  gate: number;
  tone: Tone;
}

export function newId(): string {
  return crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4)), (word) =>
    word.toString(16).padStart(8, "0")).join("");
}

export function createProject(generator = DEFAULT_GENERATOR, bpm = 128, bank = generate(generator)): Project {
  return {
    format: "acidlab-303", version: 1, id: newId(), bank, generator, bpm,
    swing: GROOVE_CONTROLS.swing.initial, gate: GROOVE_CONTROLS.gate.initial, tone: { ...DEFAULT_TONE },
  };
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Se esperaba un objeto de proyecto");
  return value as Record<string, unknown>;
}

function numberIn(value: unknown, min: number, max: number, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${path}: se esperaba un número entre ${min} y ${max}`);
  }
  return value;
}

export function parseGenerator(value: unknown): GenerateOptions {
  const g = object(value);
  if (!NOTES.includes(g.tonic as GenerateOptions["tonic"]) ||
      typeof g.scale !== "string" || !Object.hasOwn(SCALES, g.scale) ||
      typeof g.style !== "string" || !Object.hasOwn(STYLES, g.style) ||
      !Number.isInteger(g.seed)) throw new Error("Parámetros del generador inválidos");
  return {
    tonic: g.tonic as GenerateOptions["tonic"], scale: g.scale as GenerateOptions["scale"],
    style: g.style as GenerateOptions["style"], density: numberIn(g.density, 0, 1, "Densidad"),
    seed: numberIn(g.seed, 0, 0xffffffff, "Semilla"),
  };
}

export function projectText(project: Project): string {
  return JSON.stringify(project, null, 2) + "\n";
}

export function parseProjectText(text: string, legacyGenerator = DEFAULT_GENERATOR, legacyBpm = 128):
  { project: Project; migrated: boolean } {
  const raw = object(JSON.parse(text));
  if (!Object.hasOwn(raw, "format") && Object.hasOwn(raw, "patterns")) {
    const project = createProject(legacyGenerator, legacyBpm, parseBank(raw));
    project.tone.legacySlideAccent = true;
    return { project, migrated: true };
  }
  if (raw.format !== "acidlab-303" || raw.version !== 1) throw new Error("Formato o versión de proyecto desconocido");
  if (typeof raw.id !== "string" || !/^[\w-]{1,80}$/.test(raw.id)) throw new Error("ID de proyecto inválido");
  const storedTone = object(raw.tone);
  if (typeof storedTone.driveEnabled !== "boolean") throw new Error("El estado de Drive debe ser booleano");
  const tone: Tone = { ...DEFAULT_TONE, driveEnabled: storedTone.driveEnabled };
  if (storedTone.legacySlideAccent === true) tone.legacySlideAccent = true;
  else if (storedTone.legacySlideAccent !== undefined) throw new Error("Compatibilidad de Accent inválida");
  if (storedTone.waveform !== undefined) {
    if (!WAVEFORMS.includes(storedTone.waveform as Waveform)) throw new Error("Forma de onda inválida");
    tone.waveform = storedTone.waveform as Waveform;
  }
  // Los efectos llegaron después del formato v1: sin ellos quedan apagados.
  for (const [key, label] of [["delayEnabled", "Delay"], ["compEnabled", "Compresor"]] as const) {
    const value = storedTone[key];
    if (value === undefined) continue;
    if (typeof value !== "boolean") throw new Error(`El estado de ${label} debe ser booleano`);
    tone[key] = value;
  }
  if (storedTone.delayDivision !== undefined) {
    if (!DELAY_DIVISIONS.includes(storedTone.delayDivision as DelayDivision)) throw new Error("Tiempo de delay inválido");
    tone.delayDivision = storedTone.delayDivision as DelayDivision;
  }
  // Tampoco traen Tuning, Slide ni las perillas del delay.
  for (const key of ["tuning", "slide", "delayMix", "delayFeedback"] as const) {
    if (storedTone[key] === undefined) storedTone[key] = DEFAULT_TONE[key];
  }
  for (const key of Object.keys(TONE_CONTROLS) as ToneKey[]) {
    const { min, max } = TONE_CONTROLS[key];
    tone[key] = numberIn(storedTone[key], min, max, TONE_CONTROLS[key].label);
  }
  // Swing y Gate también son posteriores al formato v1.
  const groove = (key: GrooveKey) => {
    const { label, min, max, initial } = GROOVE_CONTROLS[key];
    return raw[key] === undefined ? initial : numberIn(raw[key], min, max, label);
  };
  // Mantener el orden canónico de los campos al serializar y comparar revisiones.
  const project: Project = {
    format: "acidlab-303", version: 1, id: raw.id, bank: parseBank(raw.bank),
    generator: parseGenerator(raw.generator), bpm: numberIn(raw.bpm, BPM_RANGE.min, BPM_RANGE.max, "BPM"),
    swing: groove("swing"), gate: groove("gate"), tone,
  };
  return { project, migrated: false };
}

type Entry = { project: Project; label: string; burst?: number };
export type History = { current: Project; past: Entry[]; future: Entry[] };

export function createHistory(current: Project): History {
  return { current, past: [], future: [] };
}

/** Los cambios seguidos con la misma `burst` comparten una sola entrada para deshacer. */
export function commitHistory(history: History, project: Project, label: string, burst?: number): History {
  const text = projectText(project);
  if (projectText(history.current) === text) return history;
  const last = history.past.at(-1);
  // Con algo para rehacer, hubo un deshacer en el medio: la entrada de arriba ya no se extiende.
  if (burst !== undefined && last?.burst === burst && history.future.length === 0) {
    // Si la ráfaga vuelve al punto de partida, no queda nada que deshacer.
    if (projectText(last.project) === text) return { current: last.project, past: history.past.slice(0, -1), future: [] };
    return { ...history, current: project };
  }
  const entry: Entry = { project: history.current, label, ...(burst === undefined ? {} : { burst }) };
  return { current: project, past: [...history.past.slice(-99), entry], future: [] };
}

export function moveHistory(history: History, direction: "undo" | "redo"): History {
  const from = direction === "undo" ? "past" : "future";
  const to = direction === "undo" ? "future" : "past";
  const entry = history[from].at(-1);
  if (!entry) return history;
  return {
    ...history, current: entry.project, [from]: history[from].slice(0, -1),
    [to]: [...history[to], { project: history.current, label: entry.label }],
  };
}
