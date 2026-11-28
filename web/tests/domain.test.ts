// Puerto de tests/test_domain.py + sincronía con src/td3/bank.schema.json.
import { describe, expect, it } from "vitest";
import {
  BankError,
  clearPattern,
  emptyPattern,
  GATES,
  NAME_MAX,
  NAME_RE,
  NOTES,
  OCTAVES,
  parseBank,
  parseBankText,
  parsePattern,
  PATTERN_KEYS,
  rotatePattern,
  transposePattern,
  type Pattern,
  type Step,
} from "../src/domain";
import { decodeSeq } from "../src/codec";
import { bytes, json } from "./fixtures";

type Data = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function good(): Data {
  return {
    version: 1,
    name: "demo",
    patterns: Object.fromEntries(
      PATTERN_KEYS.map((k) => [k, { steps: Array.from({ length: 16 }, () => ({ note: "F" })) }]),
    ),
  };
}

function errors(data: unknown): string[] {
  try {
    parseBank(data);
  } catch (e) {
    expect(e).toBeInstanceOf(BankError);
    return (e as BankError).errors;
  }
  return [];
}

const stepBank = (step: Data): Data => {
  const d = good();
  d.patterns.A.steps[0] = step;
  return d;
};

describe("schema compartido con Python", () => {
  const schema = json("src/td3/bank.schema.json") as Data;
  const step = schema.$defs.Step.properties;
  it("constantes == bank.schema.json", () => {
    expect(step.note.enum).toEqual([...NOTES]);
    expect(step.octave.enum).toEqual([...OCTAVES]);
    expect(step.gate.enum).toEqual([...GATES]);
    expect(schema.$defs.Patterns.required).toEqual([...PATTERN_KEYS]);
    expect(schema.properties.name.pattern).toBe(NAME_RE.source);
    expect(schema.properties.name.maxLength).toBe(NAME_MAX);
    expect(schema.properties.version.const).toBe(1);
    expect(Object.keys(schema.properties)).toEqual(["version", "name", "intent", "patterns"]);
    expect(Object.keys(step)).toEqual(["note", "octave", "accent", "slide", "gate"]);
    expect(Object.keys(schema.$defs.Pattern.properties)).toEqual(["steps", "length", "triplet"]);
  });
});

describe("Bank v1", () => {
  it("defaults", () => {
    const bank = parseBank(good());
    expect(bank.patterns.A.steps[0]).toEqual({ note: "F", octave: 0, accent: false, slide: false, gate: "on" });
    expect(bank.intent).toBeNull();
    expect([bank.patterns.A.length, bank.patterns.A.triplet]).toEqual([16, false]);
  });

  it("ejemplos del repo son válidos", () => {
    expect(parseBank(json("examples/f-phrygian-rominimal.json")).name).toBe("f-phrygian-rominimal");
    expect(parseBank(json("banks/a-minor-acid-techno.json")).name).toBe("a-minor-acid-techno");
  });

  it.each([
    ["Db", "C#"],
    ["Eb", "D#"],
    ["Gb", "F#"],
    ["Ab", "G#"],
    ["Bb", "A#"],
  ])("bemol %s → %s", (flat, sharp) => {
    expect(parseBank(stepBank({ note: flat })).patterns.A.steps[0]!.note).toBe(sharp);
  });

  it.each([
    ["note", "H"],
    ["note", "Cb"],
    ["octave", 2],
    ["accent", "yes"],
    ["slide", 1],
    ["gate", "hold"],
    ["octave", true],
  ])("campo inválido %s=%j", (field, value) => {
    expect(errors(stepBank({ note: "C", [field]: value }))).toHaveLength(1);
  });

  it("note faltante", () => {
    expect(errors(stepBank({}))).toEqual(["patterns.A.steps.0.note: campo requerido"]);
  });

  it.each<[string, (d: Data) => void]>([
    ["raíz", (d) => (d.extra = 1)],
    ["patterns", (d) => (d.patterns.E = d.patterns.A)],
    ["pattern", (d) => (d.patterns.A.extra = 1)],
    ["step", (d) => (d.patterns.A.steps[0].extra = 1)],
  ])("campo extra en %s", (_, mutate) => {
    const d = good();
    mutate(d);
    expect(errors(d)[0]).toMatch(/campo extra/);
  });

  it.each([0, 15, 17])("%i pasos", (count) => {
    const d = good();
    d.patterns.C.steps = Array.from({ length: count }, () => ({ note: "F" }));
    expect(errors(d)[0]).toMatch(/^patterns\.C\.steps: debe tener exactamente 16/);
  });

  it("variación faltante", () => {
    const d = good();
    delete d.patterns.D;
    expect(errors(d)).toEqual(["patterns.D: campo requerido"]);
  });

  it.each(["", "Upper", "-x", "a_b", "a".repeat(65)])("name inválido %j", (name) => {
    const d = good();
    d.name = name;
    expect(errors(d)[0]).toMatch(/^name: /);
  });

  it.each([2, true])("version inválida %j", (v) => {
    const d = good();
    d.version = v;
    expect(errors(d)).toHaveLength(1);
  });

  it("ruta JSON en el error (mismo formato que la CLI)", () => {
    const d = good();
    d.patterns.B.steps[3].note = "H";
    expect(errors(d)).toEqual(["patterns.B.steps.3.note: valor inválido 'H'"]);
  });

  it("JSON mal formado", () => {
    expect(() => parseBankText("{not json")).toThrow(BankError);
  });

  it("length y triplet", () => {
    for (const bad of [0, 17, true, 1.5]) {
      expect(() => parsePattern({ steps: good().patterns.A.steps, length: bad })).toThrow(BankError);
    }
    expect(parsePattern({ steps: good().patterns.A.steps, length: 8, triplet: true })).toMatchObject({
      length: 8,
      triplet: true,
    });
  });
});

describe("operaciones de patrón", () => {
  const on = (note: Step["note"], extra: Partial<Step> = {}): Step => ({ note, octave: 0, accent: false, slide: false, gate: "on", ...extra });
  const tie = (note: Step["note"], extra: Partial<Step> = {}): Step => on(note, { ...extra, gate: "tie" });
  const off = (note: Step["note"] = "C"): Step => on(note, { gate: "off" });
  const pattern = (steps: Step[], length = steps.length): Pattern => ({
    steps: [...steps, ...Array.from({ length: 16 - steps.length }, () => off())],
    length,
    triplet: true,
  });
  const head = (p: Pattern) => p.steps.slice(0, p.length);

  it("rota en círculo dentro del largo, en ambos sentidos", () => {
    const p = pattern([on("C", { accent: true }), on("D", { slide: true }), on("E"), on("F")]);
    p.steps[4] = on("B", { accent: true });
    const right = rotatePattern(p, 1);
    expect(head(right).map((s) => s.note)).toEqual(["F", "C", "D", "E"]);
    expect(right.steps[1]!.accent).toBe(true);
    expect(right.steps[2]!.slide).toBe(true);
    expect(right.steps.slice(4)).toEqual(p.steps.slice(4));
    expect(right).toMatchObject({ length: 4, triplet: true });
    expect(head(rotatePattern(p, -1)).map((s) => s.note)).toEqual(["D", "E", "F", "C"]);
    expect(rotatePattern(p, 5)).toEqual(right);
    expect(rotatePattern(p, -3)).toEqual(right);
    expect(rotatePattern(p, 4)).toEqual(p);
    expect(rotatePattern(p, 0)).toEqual(p);
  });

  it("no modifica el original", () => {
    const p = pattern([on("C"), tie("C"), off()]);
    const copy = structuredClone(p);
    rotatePattern(p, 2);
    transposePattern(p, 3);
    clearPattern(p);
    expect(p).toEqual(copy);
  });

  it("un tie que queda primero pasa a disparar la nota que prolongaba", () => {
    // La nota guardada en el tie (A) no se escucha: manda la del último `on`.
    const p = pattern([on("D", { octave: 1 }), tie("A"), on("E")]);
    expect(head(rotatePattern(p, -1))).toEqual([on("D", { octave: 1 }), on("E"), on("D", { octave: 1 })]);
  });

  it("tie copia la nota del último on después de rotar", () => {
    const p = pattern([on("C"), tie("C"), on("F"), tie("F")]);
    expect(head(rotatePattern(p, 2))).toEqual([on("F"), tie("F"), on("C"), tie("C")]);
  });

  it("un tie inicial prolonga el final del loop: al rotar conserva esa nota y la ligadura", () => {
    // La nota guardada en los ties iniciales (C) no se escucha: suena el G del final.
    const p = pattern([tie("C"), on("E"), on("G", { octave: 1 })]);
    const g = { octave: 1 } as const;
    expect(head(rotatePattern(p, 1))).toEqual([on("G", g), tie("G", g), on("E")]);
    expect(head(rotatePattern(p, -1))).toEqual([on("E"), on("G", g), tie("G", g)]);
    const long = pattern([tie("C"), tie("C"), on("E"), on("F"), tie("F")]);
    expect(head(rotatePattern(long, 1))).toEqual([on("F"), tie("F"), tie("F"), on("E"), on("F")]);
  });

  it("un tie que no suena no se convierte en nota", () => {
    expect(head(rotatePattern(pattern([on("G"), off(), tie("G")]), -1))).toEqual([off(), off(), on("G")]);
    const afterRest = pattern([off(), tie("C"), tie("C"), on("E")]);
    expect(head(rotatePattern(afterRest, -1))).toEqual([off(), off(), on("E"), off()]);
    // Al dar la vuelta: el tie inicial viene después del silencio del final.
    const wrapped = pattern([tie("C"), on("E"), off()]);
    expect(head(rotatePattern(wrapped, -1))).toEqual([on("E"), off(), off()]);
    expect(head(rotatePattern(pattern([tie("D"), tie("D")]), 1))).toEqual([off(), off()]);
  });

  it("rota un EJEMPLO que empieza con tie sin agregar notas", () => {
    const sample = decodeSeq(bytes("banks/samples/claustrophobic-sting-43.p1.seq"));
    expect(sample.steps[0]!.gate).toBe("tie");
    const rotated = head(rotatePattern(sample, 1));
    const last = sample.steps[sample.length - 1]!;
    expect(rotated[0]).toEqual(last);
    expect(rotated[1]).toEqual({ ...last, accent: false, slide: false, gate: "tie" });
    expect(rotated.slice(2)).toEqual(sample.steps.slice(1, sample.length - 1));
  });

  it("la nota guardada en un tie no bloquea la transposición", () => {
    const high = { octave: 1 } as const;
    const p = pattern([on("C"), tie("B", high)]);
    expect(head(transposePattern(p, 1)!)).toEqual([on("C#"), tie("B", high)]);
    expect(head(transposePattern(p, 12)!)).toEqual([on("C", high), tie("B", high)]);
    expect(head(transposePattern(p, -1)!)).toEqual([on("B", { octave: -1 }), tie("A#", high)]);
  });

  it("transpone con cambio de octava", () => {
    const p = pattern([on("B", { accent: true }), tie("B"), on("C", { slide: true }), off("A")]);
    expect(head(transposePattern(p, 1)!)).toEqual([
      on("C", { octave: 1, accent: true }), tie("C", { octave: 1 }), on("C#", { slide: true }), off("A"),
    ]);
    expect(head(transposePattern(p, -1)!)).toEqual([
      on("A#", { accent: true }), tie("A#"), on("B", { octave: -1, slide: true }), off("A"),
    ]);
  });

  it("rechaza la operación si una nota se va de −1..1", () => {
    const top = pattern([on("C"), on("B", { octave: 1 })]);
    expect(transposePattern(top, 1)).toBeNull();
    expect(transposePattern(top, 12)).toBeNull();
    expect(transposePattern(top, -12)).not.toBeNull();
    const bottom = pattern([on("C", { octave: -1 })]);
    expect(transposePattern(bottom, -1)).toBeNull();
    expect(transposePattern(bottom, 35)!.steps[0]).toEqual(on("B", { octave: 1 }));
  });

  it("transpone también fuera del largo e ignora los silencios", () => {
    const p = pattern([on("C"), off("B")], 1);
    p.steps[1]!.octave = 1;
    p.steps[2] = on("E");
    const out = transposePattern(p, 2)!;
    expect(out.steps[1]).toEqual(p.steps[1]);
    expect(out.steps[2]).toEqual(on("F#"));
  });

  it("limpiar deja 16 silencios y conserva largo y tresillo", () => {
    const cleared = clearPattern({ ...emptyPattern(), length: 12, triplet: true });
    expect(cleared.steps).toEqual(Array.from({ length: 16 }, () => off()));
    expect(cleared).toMatchObject({ length: 12, triplet: true });
    expect(() => parsePattern(cleared)).not.toThrow();
  });
});
