import { describe, expect, it } from "vitest";
import { clearPattern, emptyPattern, PATTERN_KEYS, type Pattern, type Step } from "../src/domain";
import { midiFile } from "../src/io";
import { encodeSmf } from "../src/midi-file";
import { createProject } from "../src/project";

/** Patrón del largo de `steps`; el resto de los 16 pasos queda como en emptyPattern (suenan, pero no se exportan). */
function pattern(steps: Partial<Step>[], triplet = false): Pattern {
  const p = emptyPattern();
  steps.forEach((s, i) => Object.assign(p.steps[i]!, s));
  return { ...p, length: steps.length, triplet };
}

const off: Partial<Step> = { gate: "off" };
const tie: Partial<Step> = { gate: "tie" };

/** Lee la pista como [tick, "on" | "off", nota, velocidad]; deltas de uno o dos bytes. */
function events(data: Uint8Array) {
  const out: [number, "on" | "off", number, number][] = [];
  let i = 22 + 7; // cabecera, MTrk y meta de tempo
  let tick = 0;
  for (;;) {
    let delta = 0;
    let byte: number;
    do {
      byte = data[i++]!;
      delta = delta * 128 + (byte & 0x7f);
    } while (byte & 0x80);
    tick += delta;
    if (data[i] === 0xff) return { notes: out, end: tick };
    out.push([tick, data[i] === 0x90 ? "on" : "off", data[i + 1]!, data[i + 2]!]);
    i += 3;
  }
}

describe("encodeSmf", () => {
  it("escribe cabecera, tempo, notas y fin de pista byte por byte", () => {
    const p = pattern([{ accent: true }, off, { note: "D", octave: 1 }]);
    expect([...encodeSmf(p, 120)]).toEqual([
      0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, // MThd: formato 0, 1 pista, 96 PPQ
      0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 27, // MTrk y su largo
      0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, // 500000 µs por negra
      0, 0x90, 36, 110,
      21, 0x80, 36, 0,
      27, 0x90, 50, 90, // paso 3: tick 48
      21, 0x80, 50, 0,
      3, 0xff, 0x2f, 0, // el patrón termina en el tick 72
    ]);
  });

  it("alarga con tie y superpone un tick con slide, también a través de un tie", () => {
    const p = pattern([{ slide: true }, tie, { note: "E" }, tie]);
    expect([...encodeSmf(p, 128).slice(18)]).toEqual([
      0, 0, 0, 27,
      0, 0xff, 0x51, 3, 0x07, 0x27, 0x0e, // 468750 µs
      0, 0x90, 36, 90,
      48, 0x90, 40, 90,
      1, 0x80, 36, 0,
      44, 0x80, 40, 0, // 72 + 21
      3, 0xff, 0x2f, 0,
    ]);
  });

  it("escribe deltas de más de un byte y conserva el largo de un patrón en silencio", () => {
    // 16 pasos de 24 ticks = 384 = 0x83 0x00.
    expect([...encodeSmf(clearPattern(emptyPattern()), 120).slice(18)]).toEqual([
      0, 0, 0, 12, 0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 0x83, 0x00, 0xff, 0x2f, 0,
    ]);
    // 6 ties: 144 + 21 = 165 = 0x81 0x25.
    const long = [...encodeSmf(pattern([{}, tie, tie, tie, tie, tie, tie]), 120)];
    expect(long.slice(33)).toEqual([0x81, 0x25, 0x80, 36, 0, 3, 0xff, 0x2f, 0]);
  });

  it("usa 32 ticks por paso con tresillo", () => {
    expect(events(encodeSmf(pattern([{}, tie, {}], true), 120))).toEqual({
      notes: [[0, "on", 36, 90], [60, "off", 36, 0], [64, "on", 36, 90], [92, "off", 36, 0]],
      end: 96,
    });
  });

  it("no superpone cuando el slide va a un silencio", () => {
    expect(events(encodeSmf(pattern([{ slide: true }, off]), 120)).notes).toEqual([[0, "on", 36, 90], [21, "off", 36, 0]]);
  });

  it("une en una sola nota el slide a la misma altura", () => {
    const p = pattern([{ slide: true, accent: true }, { slide: true }, { note: "D" }, off]);
    expect(events(encodeSmf(p, 120)).notes).toEqual([
      [0, "on", 36, 110], [48, "on", 38, 90], [49, "off", 36, 0], [69, "off", 38, 0],
    ]);
  });

  it("reataca sin superponer si el acento entra en un slide a la misma altura", () => {
    const p = pattern([{ slide: true }, { slide: true, accent: true }, { accent: true }, off]);
    expect(events(encodeSmf(p, 120)).notes).toEqual([
      [0, "on", 36, 90], [24, "off", 36, 0], [24, "on", 36, 110], [69, "off", 36, 0],
    ]);
  });

  it("lleva hasta el final la nota con slide que vuelve al principio", () => {
    expect(events(encodeSmf(pattern([{}, { note: "D", slide: true }]), 120)).notes.at(-1)).toEqual([48, "off", 38, 0]);
  });

  it("un tie inicial dispara la nota del final del loop, sin acento", () => {
    const p = pattern([{ ...tie, note: "B", accent: true }, off, { note: "G", accent: true }, tie]);
    expect(events(encodeSmf(p, 120))).toEqual({
      notes: [
        [0, "on", 43, 90], [21, "off", 43, 0],
        [48, "on", 43, 110], [96, "off", 43, 0], // llega al final porque sigue en el paso 1
      ],
      end: 96,
    });
    expect(p.steps[0]).toMatchObject({ gate: "tie", note: "B", accent: true });
  });

  it("un tie inicial hereda el slide de la nota que prolonga", () => {
    const p = pattern([tie, { note: "D" }, off, { note: "G", slide: true }]);
    expect(events(encodeSmf(p, 120)).notes).toEqual([
      [0, "on", 43, 90], [24, "on", 38, 90], [25, "off", 43, 0], [45, "off", 38, 0],
      [72, "on", 43, 90], [96, "off", 43, 0],
    ]);
  });

  it("un tie tras silencio no suena", () => {
    const silent = [pattern([off, tie, tie]), pattern([tie, tie]), pattern([tie, { note: "D" }, off])];
    expect(events(encodeSmf(silent[0]!, 120)).notes).toEqual([]);
    expect(events(encodeSmf(silent[1]!, 120)).notes).toEqual([]);
    expect(events(encodeSmf(silent[2]!, 120)).notes).toEqual([[24, "on", 38, 90], [45, "off", 38, 0]]);
  });

  it("encadena varios patrones en una pista, cada uno con su largo y tresillo", () => {
    const chain = [pattern([{}, off]), pattern([{ note: "D" }], true), pattern([off]), pattern([{ note: "E" }])];
    expect(events(encodeSmf(chain, 120))).toEqual({
      notes: [
        [0, "on", 36, 90], [21, "off", 36, 0], [48, "on", 38, 90], [76, "off", 38, 0],
        [104, "on", 40, 90], [125, "off", 40, 0],
      ],
      end: 128,
    });
  });

  it("entre patrones aplica el slide y pone el note-off primero si caen en el mismo tick", () => {
    const slid = [pattern([{ slide: true }]), pattern([{ note: "D" }])];
    expect(events(encodeSmf(slid, 120)).notes.slice(1, 3)).toEqual([[24, "on", 38, 90], [25, "off", 36, 0]]);
    // El tie inicial del segundo prolonga su propio final, no el del primero.
    const tied = [pattern([{}]), pattern([tie, { note: "D" }])];
    expect(events(encodeSmf(tied, 120)).notes.slice(0, 3)).toEqual([[0, "on", 36, 90], [24, "off", 36, 0], [24, "on", 38, 90]]);
  });
});

describe("encodeSmf con swing", () => {
  it("alarga los pasos pares y acorta los impares sin cambiar el largo", () => {
    expect(events(encodeSmf(pattern([{}, {}, {}, {}]), 120, 0.5))).toEqual({
      notes: [
        [0, "on", 36, 90], [32, "off", 36, 0], [36, "on", 36, 90], [47, "off", 36, 0],
        [48, "on", 36, 90], [80, "off", 36, 0], [84, "on", 36, 90], [95, "off", 36, 0],
      ],
      end: 96,
    });
  });

  it("redondea a ticks enteros y cada pareja sigue durando dos pasos", () => {
    for (let swing = 0; swing <= 0.75; swing += 0.05) {
      for (const triplet of [false, true]) {
        const { notes, end } = events(encodeSmf(pattern([{}, {}, {}, {}], triplet), 120, swing));
        const base = triplet ? 32 : 24;
        expect(notes.filter((n) => n[1] === "on").map((n) => n[0]))
          .toEqual([0, Math.round(base * (1 + swing)), 2 * base, 2 * base + Math.round(base * (1 + swing))]);
        expect(end).toBe(4 * base);
      }
    }
  });

  it("respeta tie y slide con el swing al máximo", () => {
    // Pasos de 42 y 6 ticks.
    const p = pattern([{ slide: true }, { note: "D", slide: true }, { note: "E" }, tie]);
    expect(events(encodeSmf(p, 120, 0.75)).notes).toEqual([
      [0, "on", 36, 90], [42, "on", 38, 90], [43, "off", 36, 0],
      [48, "on", 40, 90], [49, "off", 38, 0], [95, "off", 40, 0],
    ]);
  });

  it("reinicia el swing en cada patrón y deja derecho el paso sin pareja", () => {
    const chain = [pattern([{}, {}, { slide: true }]), pattern([{ note: "D" }, {}], true), pattern([{ note: "E" }])];
    expect(events(encodeSmf(chain, 120, 0.5))).toEqual({
      notes: [
        [0, "on", 36, 90], [32, "off", 36, 0], [36, "on", 36, 90], [47, "off", 36, 0],
        [48, "on", 36, 90], [72, "on", 38, 90], [73, "off", 36, 0], [114, "off", 38, 0],
        [120, "on", 36, 90], [134, "off", 36, 0], [136, "on", 40, 90], [157, "off", 40, 0],
      ],
      end: 160,
    });
  });
});

describe("midiFile", () => {
  it("exporta un patrón o los cuatro seguidos", async () => {
    const { bank } = createProject();
    const one = midiFile(bank, 130, "B");
    expect(one.name).toBe(`${bank.name}-B.mid`);
    expect(new Uint8Array(await one.arrayBuffer())).toEqual(encodeSmf(bank.patterns.B, 130));
    const all = midiFile(bank, 130);
    expect(all.name).toBe(`${bank.name}.mid`);
    expect(all.type).toBe("audio/midi");
    const total = PATTERN_KEYS.reduce((n, k) => n + bank.patterns[k].length * (bank.patterns[k].triplet ? 32 : 24), 0);
    expect(events(new Uint8Array(await all.arrayBuffer())).end).toBe(total);
    const swung = midiFile(bank, 130, "B", 0.5);
    expect(new Uint8Array(await swung.arrayBuffer())).toEqual(encodeSmf(bank.patterns.B, 130, 0.5));
  });
});
