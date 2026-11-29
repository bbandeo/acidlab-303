import { describe, expect, it } from "vitest";
import {
  activeCountInLength,
  assessCandidate,
  audiblePitch,
  diffSteps,
  mutationBudget,
} from "../src/creative/constraints";
import { presetPolicy, type FieldLock, type MutationRequest } from "../src/creative/types";
import { clearPattern, clonePattern, emptyPattern, type Pattern, type Step } from "../src/domain";
import { requestOf } from "./creative-fixtures";

const free = presetPolicy("free", "C", "menor-natural");
const strictPolicy = presetPolicy("strict", "C", "menor-natural");
const experimental = presetPolicy("experimental", "C", "menor-natural");

/** Copia de `p` con los pasos indicados sobrescritos. */
function edit(p: Pattern, edits: Record<number, Partial<Step>>): Pattern {
  const out = clonePattern(p);
  for (const [i, patch] of Object.entries(edits)) Object.assign(out.steps[Number(i)]!, patch);
  return out;
}

/** Todo en silencio salvo los pasos indicados. */
function silent(edits: Record<number, Partial<Step>> = {}, length = 16): Pattern {
  return edit({ ...clearPattern(emptyPattern()), length }, edits);
}

const open = (source: Pattern, overrides: Partial<MutationRequest> = {}) =>
  requestOf(source, { intensity: 100, policy: free, ...overrides });

const check = (request: MutationRequest, edits: Record<number, Partial<Step>>) =>
  assessCandidate(request, edit(request.source, edits));

// Loop de 4: tie / off / off / on. El tie inicial prolonga el último paso.
const circular = silent({ 0: { gate: "tie" }, 3: { gate: "on" } }, 4);

describe("mutationBudget", () => {
  it("is floor(intensity * length / 100)", () => {
    const source = emptyPattern();
    expect(mutationBudget(requestOf({ ...source, length: 16 }, { intensity: 25 }))).toBe(4);
    expect(mutationBudget(requestOf({ ...source, length: 7 }, { intensity: 25 }))).toBe(1);
    expect(mutationBudget(requestOf(source, { intensity: 0 }))).toBe(0);
    expect(mutationBudget(requestOf(source, { intensity: 100 }))).toBe(16);
  });
});

describe("audiblePitch", () => {
  it("resolves an initial tie circularly from the last step", () => {
    expect(audiblePitch(circular, 0)).toEqual({ note: "C", octave: 0 });
  });

  it("takes the upstream attack, not the stored tie pitch", () => {
    const p = silent({ 0: { gate: "on", note: "G", octave: 1 }, 1: { gate: "tie", note: "F" }, 2: { gate: "tie" } });
    expect(audiblePitch(p, 2)).toEqual({ note: "G", octave: 1 });
  });

  it("tie preceded by off is silent", () => {
    const p = silent({ 0: { gate: "on" }, 2: { gate: "tie", note: "F" } });
    expect(audiblePitch(p, 2)).toBeNull();
  });

  it("all ties and all rests resolve null", () => {
    const ties: Pattern = { ...emptyPattern(), steps: emptyPattern().steps.map((s) => ({ ...s, gate: "tie" })) };
    for (let i = 0; i < 16; i++) {
      expect(audiblePitch(ties, i)).toBeNull();
      expect(audiblePitch(silent(), i)).toBeNull();
    }
  });

  it("ignores the inactive tail", () => {
    const p = silent({ 0: { gate: "tie" }, 15: { gate: "on" } }, 4);
    expect(audiblePitch(p, 0)).toBeNull();
    expect(audiblePitch(p, 15)).toBeNull();
    expect(audiblePitch(p, -1)).toBeNull();
  });
});

describe("diffSteps and activeCountInLength", () => {
  it("returns sorted structural changes over all 16 stored steps", () => {
    const source = emptyPattern();
    expect(diffSteps(source, clonePattern(source))).toEqual([]);
    const candidate = edit({ ...source, length: 4 }, {
      15: { note: "D" },
      0: { octave: 1 },
      7: { accent: true },
      3: { slide: true },
      9: { gate: "off" },
    });
    expect(diffSteps(source, candidate)).toEqual([0, 3, 7, 9, 15]);
  });

  it("counts literal on and tie inside length", () => {
    const p = silent({ 0: { gate: "tie" }, 1: { gate: "on" }, 2: { gate: "tie" }, 8: { gate: "on" } }, 4);
    expect(activeCountInLength(p)).toBe(3);
  });
});

describe("format and structure", () => {
  const request = open(emptyPattern());
  const broken = (mutate: (p: Record<string, unknown>) => void): Pattern => {
    const p = clonePattern(request.source);
    mutate(p as unknown as Record<string, unknown>);
    return p;
  };

  it("malformed candidate rejected without throw", () => {
    const cases: Pattern[] = [
      null as unknown as Pattern,
      {} as Pattern,
      broken((p) => (p.steps = (p.steps as Step[]).slice(1))),
      broken((p) => delete (p.steps as Step[])[3]),
      broken((p) => delete (p.steps as Partial<Step>[])[0]!.accent),
      broken((p) => delete p.length),
      broken((p) => ((p.steps as { octave: number }[])[0]!.octave = 5)),
      broken((p) => ((p.steps as { note: string }[])[0]!.note = "Db")),
      broken((p) => (p.length = 17)),
      broken((p) => (p.extra = 1)),
      broken((p) => (p.self = p)),
    ];
    for (const candidate of cases) {
      expect(assessCandidate(request, candidate)).toEqual({
        valid: false,
        violations: ["FORMAT"],
        changedSteps: [],
        exceptions: { outsideScaleSteps: [], densityDelta: 0 },
      });
    }
  });

  it("length/triplet invariants", () => {
    for (const candidate of [
      { ...clonePattern(request.source), length: 15 },
      { ...clonePattern(request.source), triplet: true },
    ]) {
      expect(assessCandidate(request, candidate).violations).toEqual(["STRUCTURE"]);
    }
  });

  it("rejects the inactive tail even within budget, and reports it as changed", () => {
    const req7 = requestOf({ ...emptyPattern(), length: 7 }, { intensity: 25 });
    const result = check(req7, { 8: { note: "D" } });
    expect(result.valid).toBe(false);
    expect(result.violations).toContain("INACTIVE_TAIL");
    expect(result.violations).not.toContain("BUDGET");
    expect(result.changedSteps).toEqual([8]);
    expect(result.exceptions).toEqual({ outsideScaleSteps: [], densityDelta: 0 });
  });

  it("deduplicates violations in enum order", () => {
    const req = requestOf(
      { ...emptyPattern(), length: 7 },
      { intensity: 0, mode: "expression", locks: [{ index: 0, field: "step" }, { index: 0, field: "pitch" }] },
    );
    const candidate = edit({ ...req.source, triplet: true }, {
      0: { note: "C#" },
      1: { gate: "off" },
      8: { note: "D" },
      9: { note: "D" },
    });
    expect(assessCandidate(req, candidate).violations).toEqual([
      "STRUCTURE",
      "INACTIVE_TAIL",
      "LOCK",
      "BUDGET",
      "MODE",
      "HARMONY",
      "DENSITY",
    ]);
  });

  it("does not mutate request or candidate", () => {
    const req = open(circular);
    const candidate = edit(circular, { 3: { note: "D" } });
    const before = JSON.stringify([req, candidate]);
    assessCandidate(req, candidate);
    expect(JSON.stringify([req, candidate])).toBe(before);
  });
});

describe("budget", () => {
  const req = requestOf(emptyPattern(), { intensity: 25 });
  const accents = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [i, { accent: true }]));

  it("five changed positions exceed 25 percent", () => {
    expect(check(req, accents(4)).valid).toBe(true);
    expect(check(req, accents(5)).violations).toEqual(["BUDGET"]);
  });

  it("zero accepts only the exact source, even if noncanonical", () => {
    const source = silent({ 1: { note: "F", accent: true }, 3: { gate: "tie", slide: true } }, 7);
    const zero = requestOf(source, { intensity: 0 });
    expect(assessCandidate(zero, clonePattern(source))).toEqual({
      valid: true,
      violations: [],
      changedSteps: [],
      exceptions: { outsideScaleSteps: [], densityDelta: 0 },
    });
    expect(check(zero, { 1: { note: "C", accent: false } }).violations).toContain("BUDGET");
  });
});

describe("locks", () => {
  const fields = ["note", "octave", "gate", "accent", "slide"] as const;
  const patches: Record<(typeof fields)[number], Partial<Step>> = {
    note: { note: "D" },
    octave: { octave: 1 },
    gate: { gate: "off" },
    accent: { accent: true },
    slide: { slide: true },
  };
  const covered: Record<FieldLock["field"], readonly string[]> = {
    step: fields,
    pitch: ["note", "octave"],
    gate: ["gate"],
    accent: ["accent"],
    slide: ["slide"],
  };

  it.each(["step", "pitch", "gate", "accent", "slide"] as const)("%s lock protects exactly its fields", (field) => {
    const req = open(emptyPattern(), { locks: [{ index: 0, field }] });
    for (const name of fields) {
      const { violations } = check(req, { 0: patches[name] });
      expect(violations.includes("LOCK"), name).toBe(covered[field].includes(name));
    }
  });

  it("pitch lock on off with hidden note F must survive normalization", () => {
    const lockOff = open(silent({ 1: { note: "F" } }), { locks: [{ index: 1, field: "pitch" }] });
    expect(check(lockOff, { 1: { note: "C" } }).violations).toContain("LOCK");
  });

  it("compares raw fields of a locked tie even if it sounds the same", () => {
    const { violations } = check(open(circular, { locks: [{ index: 0, field: "pitch" }] }), { 0: { note: "D" } });
    expect(violations).toContain("LOCK");
    expect(violations).not.toContain("TIE_LOCK");
  });

  it("compares flags of a locked off step", () => {
    const req = open(silent(), { locks: [{ index: 2, field: "accent" }] });
    expect(check(req, { 2: { accent: true } }).violations).toContain("LOCK");
  });

  it("free does not bypass locks or structure", () => {
    const req = open(emptyPattern(), { locks: [{ index: 2, field: "accent" }] });
    const candidate = edit({ ...req.source, length: 8 }, { 2: { accent: true } });
    expect(assessCandidate(req, candidate).violations).toEqual(["STRUCTURE", "LOCK"]);
  });

  it.each(["pitch", "step"] as const)("locked circular tie rejects upstream pitch change (%s)", (field) => {
    const lockedCircular = open(circular, { locks: [{ index: 0, field }] });
    const result = check(lockedCircular, { 3: { note: "D" } });
    expect(result.violations).toContain("TIE_LOCK");
    expect(result.violations).not.toContain("LOCK");
  });

  it("locked tie rejects becoming silent", () => {
    const req = open(circular, { locks: [{ index: 0, field: "pitch" }] });
    expect(check(req, { 3: { gate: "off" } }).violations).toContain("TIE_LOCK");
  });

  it("locked silent tie must stay silent", () => {
    const source = silent({ 2: { gate: "tie" } });
    const req = open(source, { locks: [{ index: 2, field: "pitch" }] });
    expect(check(req, { 1: { gate: "on" } }).violations).toContain("TIE_LOCK");
  });

  it("gate-only lock on a tie does not protect its audible pitch", () => {
    const req = open(circular, { locks: [{ index: 0, field: "gate" }] });
    expect(check(req, { 0: { note: "D" }, 3: { note: "D" } }).valid).toBe(true);
  });
});

describe("modes", () => {
  // 0 on, 1 tie, 2 off, 3 on
  const source = silent({ 0: { gate: "on" }, 1: { gate: "tie" }, 3: { gate: "on" } }, 4);
  const mode = (m: MutationRequest["mode"]) => open(source, { mode: m });

  it("mode melody rejects gate and accent changes", () => {
    const melody = mode("melody");
    expect(check(melody, { 3: { gate: "off" } }).violations).toEqual(["MODE"]);
    expect(check(melody, { 3: { accent: true } }).violations).toEqual(["MODE"]);
    expect(check(melody, { 3: { slide: true } }).violations).toEqual(["MODE"]);
    expect(check(melody, { 2: { note: "D" } }).violations).toContain("MODE");
  });

  it("melody allows attack pitch with its dependent tie", () => {
    expect(check(mode("melody"), { 0: { note: "D" }, 1: { note: "D" } }).valid).toBe(true);
    expect(check(mode("melody"), { 3: { octave: 1 } }).valid).toBe(true);
  });

  it("melody rejects rewriting an unaffected tie", () => {
    expect(check(mode("melody"), { 1: { note: "D" } }).violations).toEqual(["MODE", "TIE_SEMANTICS"]);
  });

  it("rhythm rejects pitch of surviving attack", () => {
    expect(check(mode("rhythm"), { 3: { note: "D" } }).violations).toEqual(["MODE"]);
    expect(check(mode("rhythm"), { 3: { accent: true } }).violations).toEqual(["MODE"]);
    expect(check(mode("rhythm"), { 3: { slide: true } }).violations).toEqual(["MODE"]);
  });

  it("rhythm allows gate changes, their fields and affected ties", () => {
    expect(check(mode("rhythm"), { 2: { gate: "on", note: "G", octave: 1, accent: true } }).valid).toBe(true);
    // El nuevo ataque en 1 deja de ser tie; el 2 pasa a prolongarlo.
    expect(check(mode("rhythm"), { 1: { gate: "on", note: "D" }, 2: { gate: "tie", note: "D" } }).valid).toBe(true);
    const chain = open(silent({ 0: { gate: "on" }, 1: { gate: "on", note: "D" }, 2: { gate: "tie", note: "D" } }), {
      mode: "rhythm",
    });
    expect(check(chain, { 1: { gate: "tie", note: "C" }, 2: { note: "C" } }).valid).toBe(true);
  });

  it("expression allows accent and slide on attacks only", () => {
    const expression = mode("expression");
    expect(check(expression, { 0: { accent: true }, 3: { slide: true } }).valid).toBe(true);
    expect(check(expression, { 3: { note: "D" } }).violations).toEqual(["MODE"]);
    expect(check(expression, { 3: { gate: "off" } }).violations).toEqual(["MODE"]);
    expect(check(expression, { 1: { accent: true } }).violations).toContain("MODE");
  });

  it("expression rejects off accent edits", () => {
    expect(check(mode("expression"), { 2: { accent: true } }).violations).toContain("MODE");
  });

  it("mixed is the union and still rejects hidden metadata edits", () => {
    const mixed = mode("mixed");
    expect(check(mixed, { 0: { note: "D", accent: true }, 1: { note: "D" }, 3: { gate: "off" } }).valid).toBe(true);
    expect(check(mixed, { 2: { note: "D" } }).violations).toContain("MODE");
  });
});

describe("tie semantics", () => {
  it("repair does not rewrite untouched invalid legacy steps", () => {
    // off con nota y flags ocultos, tie huérfano y tie con nota vieja: todo intacto.
    const source = silent({
      0: { gate: "on" },
      2: { note: "F", accent: true, slide: true },
      3: { gate: "tie", note: "F#", accent: true },
      5: { gate: "on" },
      6: { gate: "tie", note: "A", slide: true },
    });
    const req = open(source, { mode: "expression" });
    expect(assessCandidate(req, clonePattern(source)).valid).toBe(true);
    expect(check(req, { 0: { accent: true } }).valid).toBe(true);
    expect(check(open(source), { 3: { note: "C" } }).valid).toBe(false);
  });

  it("requires canonical fields on a new off", () => {
    const source = silent({ 0: { gate: "on", note: "D", octave: 1, accent: true, slide: true } });
    const req = open(source);
    const canonical: Partial<Step> = { gate: "off", note: "C", octave: 0, accent: false, slide: false };
    expect(check(req, { 0: canonical }).valid).toBe(true);
    for (const dirty of [{ note: "D" }, { octave: 1 }, { accent: true }, { slide: true }] as Partial<Step>[]) {
      expect(check(req, { 0: { ...canonical, ...dirty } }).violations).toEqual(["TIE_SEMANTICS"]);
    }
  });

  it("requires upstream pitch and no expression on a new tie", () => {
    const req = open(silent({ 0: { gate: "on", note: "G", octave: 1 } }));
    const canonical: Partial<Step> = { gate: "tie", note: "G", octave: 1 };
    expect(check(req, { 1: canonical }).valid).toBe(true);
    for (const dirty of [{ note: "D" }, { octave: 0 }, { accent: true }, { slide: true }] as Partial<Step>[]) {
      expect(check(req, { 1: { ...canonical, ...dirty } }).violations).toEqual(["TIE_SEMANTICS"]);
    }
  });

  it("rejects newly orphaned ties", () => {
    expect(check(open(silent()), { 1: { gate: "tie" } }).violations).toEqual(["TIE_SEMANTICS"]);
    expect(check(open(circular), { 3: { gate: "off" } }).violations).toEqual(["TIE_SEMANTICS"]);
    expect(check(open(circular), { 3: { gate: "off" }, 0: { gate: "off" } }).valid).toBe(true);
  });

  it("requires affected ties to follow their upstream attack", () => {
    const req = open(circular);
    expect(check(req, { 3: { note: "D" } }).violations).toEqual(["TIE_SEMANTICS"]);
    expect(check(req, { 3: { note: "D" }, 0: { note: "D" } }).valid).toBe(true);
  });

  it("keeps legacy flags on an affected tie that only follows pitch", () => {
    const source = silent({ 0: { gate: "on" }, 1: { gate: "tie", accent: true } });
    const req = open(source, { mode: "melody" });
    expect(check(req, { 0: { note: "D" }, 1: { note: "D" } }).valid).toBe(true);
  });
});

describe("harmony", () => {
  // C# fuera de escala preexistente en 0; ataques C en 1 y 2.
  const legacy = silent({ 0: { gate: "on", note: "C#" }, 1: { gate: "on" }, 2: { gate: "on" } });
  const three = silent({ 0: { gate: "on" }, 1: { gate: "on" }, 2: { gate: "on" } });

  it("strict ignores unchanged legacy outside attacks", () => {
    const strict = open(legacy, { policy: strictPolicy });
    const result = check(strict, { 1: { note: "D" }, 0: { accent: true } });
    expect(result.valid).toBe(true);
    expect(result.exceptions.outsideScaleSteps).toEqual([]);
    expect(check(strict, { 1: { note: "E" } }).violations).toEqual(["HARMONY"]);
  });

  it("bounded counts new outside attacks against the source", () => {
    const bounded2 = open(three, { policy: experimental });
    const twoOutside = check(bounded2, { 0: { note: "C#" }, 1: { note: "E" } });
    expect(twoOutside.valid).toBe(true);
    expect(twoOutside.exceptions.outsideScaleSteps).toEqual([0, 1]);
    const threeOutside = check(bounded2, { 0: { note: "C#" }, 1: { note: "E" }, 2: { note: "F#" } });
    expect(threeOutside.violations).toContain("HARMONY");
    expect(threeOutside.exceptions.outsideScaleSteps).toEqual([0, 1, 2]);
  });

  it("legacy outside note changed octave counts as new outside", () => {
    const result = check(open(legacy, { policy: strictPolicy }), { 0: { octave: 1 } });
    expect(result.exceptions.outsideScaleSteps).toEqual([0]);
    expect(result.violations).toEqual(["HARMONY"]);
  });

  it("counts a tie turned into an outside attack, but never a tie", () => {
    const source = silent({ 0: { gate: "on", note: "C#" }, 1: { gate: "tie", note: "C#" } });
    expect(check(open(source), { 1: { gate: "on" } }).exceptions.outsideScaleSteps).toEqual([1]);
    expect(check(open(source), { 2: { gate: "tie", note: "C#" } }).exceptions.outsideScaleSteps).toEqual([]);
  });

  it("free reports exceptions without rejecting", () => {
    const result = check(open(three), { 0: { note: "C#" }, 1: { note: "E" }, 2: { note: "F#" } });
    expect(result.valid).toBe(true);
    expect(result.exceptions.outsideScaleSteps).toEqual([0, 1, 2]);
  });
});

describe("density", () => {
  const source = silent({ 0: { gate: "on" }, 1: { gate: "on" }, 2: { gate: "on" } });
  const density1 = open(source, { policy: experimental });
  const exact = open(source, { policy: strictPolicy });
  const on: Partial<Step> = { gate: "on" };
  const off: Partial<Step> = { gate: "off" };

  it("bounded accepts one step in either direction and rejects two", () => {
    const plusOne = check(density1, { 4: on });
    expect(plusOne.valid).toBe(true);
    expect(plusOne.exceptions.densityDelta).toBe(1);
    const minusOne = check(density1, { 0: off });
    expect(minusOne.valid).toBe(true);
    expect(minusOne.exceptions.densityDelta).toBe(-1);
    expect(check(density1, { 4: on, 5: on }).violations).toEqual(["DENSITY"]);
    const minusTwo = check(density1, { 0: off, 1: off });
    expect(minusTwo.violations).toEqual(["DENSITY"]);
    expect(minusTwo.exceptions.densityDelta).toBe(-2);
  });

  it("exact rejects both directions but allows a swap", () => {
    expect(check(exact, { 4: on }).valid).toBe(false);
    expect(check(exact, { 0: off }).violations).toEqual(["DENSITY"]);
    expect(check(exact, { 0: off, 4: on }).valid).toBe(true);
  });

  it("counts ties as density", () => {
    expect(check(exact, { 3: { gate: "tie" } }).exceptions.densityDelta).toBe(1);
  });

  it("free allows any delta", () => {
    expect(check(open(source), { 4: on, 5: on, 6: on }).valid).toBe(true);
  });
});
