// Export a Standard MIDI File (.mid): formato 0, una pista, canal 1.

import { clonePattern, resolveTies, type Pattern, type Step } from "./domain";
import { midiOf, pairSwing } from "./synth";

const PPQ = 96;
/** Un paso es una semicorchea; con tresillo, una corchea de tresillo. */
const STEP_TICKS = PPQ / 4;
const TRIPLET_TICKS = PPQ / 3;
/** Parte del paso que dura la nota cuando no se liga con la siguiente. */
const GATE = 7 / 8;
const VELOCITY = 90;
const ACCENT_VELOCITY = 110;

interface Slot {
  at: number;
  ticks: number;
  step: Step;
}

interface Note {
  pitch: number;
  velocity: number;
  on: number;
  off: number;
  slide: boolean;
}

/**
 * Pone un patrón a partir del tick `at`, con los `tie` ya resueltos. Un `tie` inicial prolonga el final
 * del loop: como en el archivo no hay nada sonando de ese patrón, dispara la nota (sin acento, igual que
 * al rotarlo) y hereda su slide.
 */
function slotsOf(pattern: Pattern, at: number, swing: number): Slot[] {
  const steps = clonePattern(pattern).steps.slice(0, pattern.length);
  const wrapped = [...steps].reverse().find((s) => s.gate !== "tie");
  const slide = wrapped?.slide ?? false;
  resolveTies(steps);
  const first = steps[0]!;
  if (first.gate === "tie") Object.assign(first, { accent: false, slide });
  const base = pattern.triplet ? TRIPLET_TICKS : STEP_TICKS;
  let next = at;
  return steps.map((step, i) => {
    // En ticks enteros: el impar toma lo que deja el par, así cada pareja sigue durando dos pasos.
    const long = Math.round(base * (1 + pairSwing(swing, i, steps.length)));
    const slot = { at: next, ticks: i % 2 ? 2 * base - long : long, step };
    next += slot.ticks;
    return slot;
  });
}

/** Convierte los patrones, uno detrás del otro, en notas con tiempos en ticks. */
function notesOf(patterns: readonly Pattern[], swing: number): { notes: Note[]; end: number } {
  const notes: Note[] = [];
  let end = 0;
  let sounding: Note | null = null;
  let opening: Step | undefined;
  for (const pattern of patterns) {
    const slots = slotsOf(pattern, end, swing);
    opening ??= slots[0]!.step;
    for (const [i, { at, ticks, step }] of slots.entries()) {
      end = at + ticks;
      if (step.gate === "off") {
        sounding = null;
        continue;
      }
      const off = at + Math.round(ticks * GATE);
      // Dentro del patrón, un `tie` que quedó resuelto siempre tiene una nota sonando antes.
      if (step.gate === "tie" && i > 0) {
        sounding!.off = off;
        continue;
      }
      const pitch = midiOf(step);
      if (sounding?.slide) {
        // Slide a la misma altura: superponer haría que el note-off corte la nota nueva.
        const same = sounding.pitch === pitch;
        // Es una sola nota, salvo que el acento entre recién acá: la velocidad solo viaja en un note-on.
        if (same && (!step.accent || sounding.velocity === ACCENT_VELOCITY)) {
          Object.assign(sounding, { off, slide: step.slide });
          continue;
        }
        sounding.off = same ? at : at + 1;
      } else if (sounding && step.gate === "tie") sounding.off = at;
      sounding = { pitch, velocity: step.accent ? ACCENT_VELOCITY : VELOCITY, on: at, off, slide: step.slide };
      notes.push(sounding);
    }
  }
  // Al repetir el archivo, la última nota llega hasta el final si se liga con la primera.
  if (sounding && (opening?.gate === "tie" || (sounding.slide && opening?.gate === "on"))) sounding.off = end;
  return { notes, end };
}

/** Cantidad de largo variable: 7 bits por byte, el bit alto marca que sigue otro. */
function vlq(value: number): number[] {
  const out = [value & 0x7f];
  for (let rest = value >>> 7; rest > 0; rest >>>= 7) out.unshift((rest & 0x7f) | 0x80);
  return out;
}

const bigEndian = (value: number, size: number) =>
  Array.from({ length: size }, (_, i) => (value >>> (8 * (size - 1 - i))) & 0xff);
const chunk = (id: string, data: number[]) =>
  [...Array.from(id, (c) => c.charCodeAt(0)), ...bigEndian(data.length, 4), ...data];

/** Un patrón, o varios seguidos en la misma pista (el banco A→D). */
export function encodeSmf(patterns: Pattern | readonly Pattern[], bpm: number, swing = 0): Uint8Array<ArrayBuffer> {
  const { notes, end } = notesOf("steps" in patterns ? [patterns] : patterns, swing);
  const events = [
    ...notes.map((n) => ({ tick: n.on, order: 1, data: [0x90, n.pitch, n.velocity] })),
    ...notes.map((n) => ({ tick: n.off, order: 0, data: [0x80, n.pitch, 0] })),
  ];
  // En el mismo tick, primero los note-off.
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);

  const track = [0, 0xff, 0x51, 3, ...bigEndian(Math.round(60_000_000 / bpm), 3)];
  let last = 0;
  for (const { tick, data } of events) {
    track.push(...vlq(tick - last), ...data);
    last = tick;
  }
  // El fin de pista cae al final del último patrón, así el clip conserva su largo aunque termine en silencio.
  track.push(...vlq(end - last), 0xff, 0x2f, 0);

  const header = [...bigEndian(0, 2), ...bigEndian(1, 2), ...bigEndian(PPQ, 2)];
  return new Uint8Array([...chunk("MThd", header), ...chunk("MTrk", track)]);
}
