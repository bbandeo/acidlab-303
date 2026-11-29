// Compatibilidad de los candidatos de `mutation-v1` con el formato .seq. Fija la semántica actual del codec
// contra las fixtures reales del repositorio; nada de esto se probó en el equipo.

import { describe, expect, it } from "vitest";
import { decodeSeq, encodeSeq, seqFirmware } from "../src/codec";
import { generateCandidates } from "../src/creative/mutation";
import { presetPolicy, type MutationMode } from "../src/creative/types";
import {
  clearPattern,
  clonePattern,
  emptyPattern,
  normalize,
  parsePattern,
  PATTERN_KEYS,
  resolveTies,
  type Pattern,
  type Step,
} from "../src/domain";
import { requestOf } from "./creative-fixtures";
import { bytes } from "./fixtures";

// Las mismas fixtures binarias que codec.test.ts exige byte a byte.
const SEQ_FIXTURES = [
  "seq/koxo-A.seq",
  "seq/acidiction.seq",
  "seq/bass_line_16.seq",
  ...PATTERN_KEYS.map((k) => `banks/a-minor-acid-techno/a-minor-acid-techno-${k}.seq`),
];

/** Copia de `p` con los pasos indicados sobrescritos. */
function edit(p: Pattern, edits: Record<number, Partial<Step>>): Pattern {
  const out = clonePattern(p);
  for (const [i, patch] of Object.entries(edits)) Object.assign(out.steps[Number(i)]!, patch);
  return out;
}

const silent = (length: number, edits: Record<number, Partial<Step>>) =>
  edit({ ...clearPattern(emptyPattern()), length }, edits);

// Loop de 4: el `tie` inicial prolonga el `on` del último paso.
const circular = silent(4, { 0: { gate: "tie", note: "G", octave: 1 }, 3: { gate: "on", note: "G", octave: 1 } });
const inactiveTail = silent(5, {
  0: { gate: "on", note: "D#" },
  1: { gate: "tie", note: "D#" },
  3: { gate: "on", note: "A", octave: -1, accent: true },
  5: { gate: "on", note: "F", octave: 1, slide: true },
  6: { gate: "tie", note: "F", octave: 1 },
  15: { gate: "on", note: "B", accent: true },
});
const noncanonical = silent(8, {
  0: { gate: "on", note: "E" },
  1: { gate: "off", note: "A#", octave: 1, accent: true, slide: true },
  2: { gate: "tie", note: "F#", accent: true },
  4: { gate: "on", note: "B", octave: -1, slide: true },
  5: { gate: "tie", note: "C#", slide: true },
});
const tripletTies: Pattern = {
  ...silent(12, {
    0: { gate: "tie" },
    1: { gate: "tie" },
    2: { gate: "on", note: "C#", octave: -1 },
    11: { gate: "on", note: "A#", octave: 1 },
  }),
  triplet: true,
};

const HANDMADE: [string, Pattern][] = [
  ["circular", circular],
  ["tail inactivo", inactiveTail],
  ["no canónico", noncanonical],
  ["tresillo con ties iniciales", tripletTies],
  ["todo on", emptyPattern()],
  ["todo silencio", clearPattern(emptyPattern())],
];
const SOURCES: [string, Pattern][] = [
  ...SEQ_FIXTURES.map((rel): [string, Pattern] => [rel, decodeSeq(bytes(rel))]),
  ...HANDMADE,
];

/**
 * Oráculo de lo que conserva el formato, sobre los 16 pasos y en línea recta (sin dar la vuelta ni mirar el
 * largo): `on` intacto; `off` es C0 sin flags; `tie` toma el último `on` anterior (C0 si no hay) sin flags.
 */
function seqForm(p: Pattern): Pattern {
  const steps = p.steps.map((step, i): Step => {
    if (step.gate === "on") return { ...step };
    const prior = step.gate === "tie" ? p.steps.slice(0, i).findLast((s) => s.gate === "on") : undefined;
    return { note: prior?.note ?? "C", octave: prior?.octave ?? 0, accent: false, slide: false, gate: step.gate };
  });
  return { steps, length: p.length, triplet: p.triplet };
}

/** Lo que suena en el loop, según `resolveTies` del dominio: los `tie` huérfanos quedan en silencio. */
function loopView(p: Pattern) {
  const head = clonePattern(p).steps.slice(0, p.length);
  resolveTies(head);
  return head.map((s) =>
    s.gate === "off" ? "off" : [s.gate, s.note, s.octave, s.gate === "on" && s.accent, s.gate === "on" && s.slide],
  );
}

/** Ida y vuelta por .seq de un patrón que el dominio acepta. */
function expectSeqCompatible(p: Pattern, context: string): void {
  const before = JSON.stringify(p);
  expect(parsePattern(p), context).toEqual(p);
  const data = encodeSeq(p);
  const decoded = decodeSeq(data);
  expect(encodeSeq(decoded), context).toEqual(data);
  expect(decoded, context).toEqual(seqForm(p));
  expect(loopView(decoded), context).toEqual(loopView(p));
  expect(decodeSeq(encodeSeq(decoded)), context).toEqual(decoded);
  expect(JSON.stringify(p), context).toBe(before);
}

describe("fixtures binarias existentes", () => {
  it.each(SEQ_FIXTURES)("round-trip byte a byte %s", (rel) => {
    const data = bytes(rel);
    expect(encodeSeq(decodeSeq(data), seqFirmware(data))).toEqual(data);
  });

  it("acidiction trae un tail inactivo", () => {
    const p = decodeSeq(bytes("seq/acidiction.seq"));
    expect(p.length).toBe(8);
    expect(p.steps.slice(8).every((s) => s.gate === "tie")).toBe(true);
  });
});

describe("candidatos aceptados", () => {
  const MODES: MutationMode[] = ["rhythm", "melody", "expression", "mixed"];
  const PRESETS = ["strict", "experimental", "free"] as const;
  const SEEDS = [0, 1, 42, 0xffffffff];

  it.each(SOURCES)(
    "ida y vuelta por .seq desde %s",
    (name, source) => {
      expectSeqCompatible(source, name);
      let count = 0;
      for (const mode of MODES) {
        for (const preset of PRESETS) {
          for (const seed of SEEDS) {
            for (const intensity of [25, 100]) {
              const policy = presetPolicy(preset, "C", "menor-natural");
              const batch = generateCandidates(requestOf(source, { mode, policy, seed, intensity }));
              for (const [i, { pattern }] of batch.candidates.entries()) {
                const context = `${name} ${mode} ${preset} seed ${seed} intensity ${intensity} #${i}`;
                expectSeqCompatible(pattern, context);
                const decoded = decodeSeq(encodeSeq(pattern));
                expect(decoded.length, context).toBe(source.length);
                expect(decoded.triplet, context).toBe(source.triplet);
                // El tail inactivo del candidato es el del origen, y en .seq quedan ambos igual salvo la
                // nota de un `tie`, que el formato deduce de los pasos anteriores.
                expect(pattern.steps.slice(source.length), context).toEqual(source.steps.slice(source.length));
                const original = seqForm(source);
                for (let j = source.length; j < 16; j++) {
                  expect(decoded.steps[j]!.gate, context).toBe(original.steps[j]!.gate);
                  if (decoded.steps[j]!.gate !== "tie") {
                    expect(decoded.steps[j], context).toEqual(original.steps[j]);
                  }
                }
                count++;
              }
            }
          }
        }
      }
      console.info(`creative-codec ${name}: ${count} candidatos`);
      expect(count).toBeGreaterThan(0);
    },
    120_000,
  );
});

describe("limitaciones del formato .seq", () => {
  it("un tie inicial circular se guarda como tie en C0, aunque en el loop suena la nota del final", () => {
    const decoded = decodeSeq(encodeSeq(circular));
    expect(circular.steps[0]).toMatchObject({ gate: "tie", note: "G", octave: 1 });
    expect(decoded.steps[0]).toMatchObject({ gate: "tie", note: "C", octave: 0 });
    // La nota se recupera mirando el loop: gates y `on` se conservan.
    expect(loopView(decoded)).toEqual(loopView(circular));
    expect(loopView(decoded)[0]).toEqual(["tie", "G", 1, false, false]);
  });

  it("normalize no es la forma del .seq: convierte en on el tie inicial y el codec no", () => {
    expect(normalize(clonePattern(circular)).steps[0]!.gate).toBe("on");
    expect(decodeSeq(encodeSeq(circular)).steps[0]!.gate).toBe("tie");
  });

  it("sin tie inicial, normalize coincide con la forma del .seq", () => {
    expect(normalize(clonePattern(noncanonical))).toEqual(decodeSeq(encodeSeq(noncanonical)));
  });

  it("los metadatos de off y tie no sobreviven y el patrón del proyecto no se reescribe", () => {
    const original = clonePattern(noncanonical);
    const decoded = decodeSeq(encodeSeq(noncanonical));
    expect(decoded).not.toEqual(noncanonical);
    expect(decoded.steps[1]).toEqual({ note: "C", octave: 0, accent: false, slide: false, gate: "off" });
    expect(decoded.steps[2]).toEqual({ note: "E", octave: 0, accent: false, slide: false, gate: "tie" });
    expect(noncanonical).toEqual(original);
  });
});
