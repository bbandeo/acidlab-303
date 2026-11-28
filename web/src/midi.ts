// EXPERIMENTAL (fase 5): envío del patrón al TD-3 por USB-OTG vía Web MIDI.
// El SysEx (codec.encodeSysex) NO está verificado en hardware: ver docs/FORMAT.md §SysEx.
// Solo se muestra en la UI con ?experimental=midi o el toggle de ajustes.
// La entrada por CC (perillas de un controlador) usa la misma flag y se activa en la pantalla MIDI.

import { encodeSysex } from "./codec";
import type { Pattern } from "./domain";
import { previewTone, TONE_CONTROLS, type Tone, type ToneKey } from "./project";
import { getPref, setPref } from "./storage";

export function midiFlagEnabled(): boolean {
  const q = new URLSearchParams(location.search).get("experimental");
  return q === "midi" || getPref("experimental-midi") === "1";
}

export function setMidiFlag(on: boolean): void {
  setPref("experimental-midi", on ? "1" : "0");
}

export function midiSupported(): boolean {
  return typeof navigator !== "undefined" && "requestMIDIAccess" in navigator;
}

export async function openMidi(): Promise<MIDIAccess> {
  return navigator.requestMIDIAccess({ sysex: true });
}

export function outputs(access: MIDIAccess): MIDIOutput[] {
  return [...access.outputs.values()];
}

/** group 0–3 (I–IV), slot 0–15. Devuelve los bytes enviados (para mostrarlos/depurar). */
export function sendPattern(out: MIDIOutput, pattern: Pattern, group: number, slot: number): Uint8Array {
  const bytes = encodeSysex(pattern, group, slot);
  out.send(bytes);
  return bytes;
}

export function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join(" ");
}

/** Número de CC → control de timbre. Se escucha en cualquier canal. */
export const CC_TONE: Readonly<Record<number, ToneKey>> = {
  74: "cutoff", 71: "resonance", 72: "decay", 73: "envelope", 16: "accent", 5: "slide", 12: "tuning", 13: "drive",
};
export const CC_VOLUME = 7;
/** Pausa entre mensajes a partir de la cual empieza otra entrada para deshacer. */
export const CC_BURST_MS = 600;

/** Número y valor de un mensaje Control Change; null para cualquier otro mensaje. */
export function parseControlChange(data: ArrayLike<number> | null): { cc: number; value: number } | null {
  if (!data || data.length < 3 || (data[0]! & 0xf0) !== 0xb0) return null;
  return { cc: data[1]!, value: data[2]! };
}

/** Lleva un valor de CC (0–127) al rango de un control, en múltiplos de su paso desde el mínimo. */
function ccScale(value: number, { min, max, step }: { min: number; max: number; step: number }): number {
  return min + Math.round((value / 127) * (max - min) / step) * step;
}

/** Timbre que resulta de un CC; el mismo objeto si el CC no está en el mapa o no cambia nada. */
export function ccToTone(cc: number, value: number, tone: Tone): Tone {
  const control = CC_TONE[cc];
  return control ? previewTone(tone, control, ccScale(value, TONE_CONTROLS[control])) : tone;
}

/** Volumen de escucha (0–100) que marca el CC 7. */
export const ccToVolume = (value: number): number => ccScale(value, { min: 0, max: 100, step: 1 });

export interface Burst {
  id: number;
  /** Momento del último mensaje, en ms. */
  at: number;
}

/**
 * Ráfaga a la que pertenece un CC que llega en `now`: sigue la anterior si no hubo una pausa.
 * Un CC que no mueve el timbre (mod wheel, sustain, volumen) no la inicia ni la prolonga.
 */
export function nextBurst(last: Burst | null, cc: number, now: number): Burst | null {
  if (!CC_TONE[cc]) return last;
  if (!last) return { id: 1, at: now };
  return { id: now - last.at > CC_BURST_MS ? last.id + 1 : last.id, at: now };
}

/**
 * Escucha los CC de todas las entradas, también las que se enchufan después.
 * Devuelve la función que quita todos los listeners.
 */
export function listenControlChange(access: MIDIAccess, onChange: (cc: number, value: number) => void): () => void {
  const listening = new Set<MIDIInput>();
  const onMessage = (event: Event) => {
    const message = parseControlChange((event as MIDIMessageEvent).data);
    if (message) onChange(message.cc, message.value);
  };
  const drop = (input: MIDIInput) => {
    input.removeEventListener("midimessage", onMessage);
    listening.delete(input);
  };
  const sync = () => {
    const connected = new Set([...access.inputs.values()].filter((input) => input.state === "connected"));
    for (const input of listening) if (!connected.has(input)) drop(input);
    for (const input of connected) {
      if (listening.has(input)) continue;
      listening.add(input);
      input.addEventListener("midimessage", onMessage);
      // Con addEventListener no todos los navegadores abren el puerto solos.
      void input.open().catch(() => {});
    }
  };
  access.addEventListener("statechange", sync);
  sync();
  return () => {
    access.removeEventListener("statechange", sync);
    for (const input of listening) drop(input);
  };
}
