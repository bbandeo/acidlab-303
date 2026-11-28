import { describe, expect, it } from "vitest";
import { CC_BURST_MS, CC_TONE, CC_VOLUME, ccToTone, ccToVolume, listenControlChange, nextBurst, parseControlChange } from "../src/midi";
import { commitHistory, createHistory, createProject, DEFAULT_TONE, moveHistory, parseProjectText, projectText, TONE_CONTROLS, type History, type Tone } from "../src/project";

describe("ccToTone", () => {
  it("mapea cada CC a su control", () => {
    expect(CC_TONE).toEqual({
      74: "cutoff", 71: "resonance", 72: "decay", 73: "envelope", 16: "accent", 5: "slide", 12: "tuning", 13: "drive",
    });
  });

  it("lleva 0 y 127 a los extremos y respeta el paso en todo el recorrido", () => {
    for (const [cc, control] of Object.entries(CC_TONE)) {
      const { min, max, step } = TONE_CONTROLS[control];
      expect(ccToTone(Number(cc), 0, DEFAULT_TONE)[control]).toBe(min);
      expect(ccToTone(Number(cc), 127, DEFAULT_TONE)[control]).toBe(max);
      for (let value = 0; value <= 127; value++) {
        const result = ccToTone(Number(cc), value, DEFAULT_TONE)[control];
        expect(result).toBeGreaterThanOrEqual(min);
        expect(result).toBeLessThanOrEqual(max);
        expect((result - min) % step).toBe(0);
      }
    }
  });

  it("deja Tuning en cero en el centro del recorrido", () => {
    const tuned = { ...DEFAULT_TONE, tuning: 5 };
    expect(ccToTone(12, 63, tuned).tuning).toBe(0);
    expect(ccToTone(12, 64, tuned).tuning).toBe(0);
  });

  it("cambia un solo control sin tocar el original", () => {
    const tone = { ...DEFAULT_TONE };
    expect(ccToTone(74, 127, tone)).toEqual({ ...DEFAULT_TONE, cutoff: 2000 });
    expect(tone).toEqual(DEFAULT_TONE);
  });

  it("devuelve el mismo timbre si el CC no está en el mapa o no cambia el valor", () => {
    expect(ccToTone(1, 100, DEFAULT_TONE)).toBe(DEFAULT_TONE);
    expect(ccToTone(7, 100, DEFAULT_TONE)).toBe(DEFAULT_TONE);
    const top = { ...DEFAULT_TONE, cutoff: 2000 };
    expect(ccToTone(74, 127, top)).toBe(top);
  });

  it("al mover Accent suelta la compatibilidad de los proyectos viejos", () => {
    const legacy: Tone = { ...DEFAULT_TONE, legacySlideAccent: true };
    expect(ccToTone(74, 0, legacy).legacySlideAccent).toBe(true);
    expect(ccToTone(16, 127, legacy)).not.toHaveProperty("legacySlideAccent");
  });

  it("deja un proyecto que se puede volver a abrir", () => {
    const project = createProject();
    for (const cc of Object.keys(CC_TONE).map(Number)) {
      const edited = { ...project, tone: ccToTone(cc, 41, project.tone) };
      expect(parseProjectText(projectText(edited)).project).toEqual(edited);
    }
  });
});

it("CC 7 recorre el volumen de 0 a 100 en enteros", () => {
  expect([0, 64, 127].map(ccToVolume)).toEqual([0, 50, 100]);
});

it("reconoce Control Change en cualquier canal e ignora el resto", () => {
  expect(parseControlChange([0xb0, 74, 10])).toEqual({ cc: 74, value: 10 });
  expect(parseControlChange(new Uint8Array([0xbf, 7, 127]))).toEqual({ cc: 7, value: 127 });
  for (const data of [[0x90, 74, 10], [0xe0, 0, 64], [0xf8], [0xb0, 74], null]) {
    expect(parseControlChange(data)).toBeNull();
  }
});

describe("historial con ráfagas de CC", () => {
  const initial = createProject();
  const turn = (history: History, value: number, burst: number) => commitHistory(
    history, { ...history.current, tone: ccToTone(74, value, history.current.tone) }, "cambio por MIDI", burst);

  it("agrupa los mensajes seguidos y separa los que vienen después de una pausa", () => {
    const first = nextBurst(null, 74, 1000)!;
    const same = nextBurst(first, 71, 1000 + CC_BURST_MS)!;
    const other = nextBurst(same, 74, same.at + CC_BURST_MS + 1)!;
    expect(same.id).toBe(first.id);
    expect(other.id).not.toBe(first.id);
  });

  it("los CC que no mueven el timbre no prolongan la ráfaga", () => {
    expect(nextBurst(null, 1, 1000)).toBeNull();
    const first = nextBurst(null, 74, 1000)!;
    let burst = first;
    for (let now = 1400; now <= 4200; now += 400) {
      for (const cc of [1, CC_VOLUME, 11, 64]) burst = nextBurst(burst, cc, now)!;
    }
    expect(burst).toBe(first);
    expect(nextBurst(burst, 71, 4300)!.id).not.toBe(first.id);
  });

  it("una ráfaga entera se deshace y se rehace de una vez", () => {
    let history = createHistory(initial);
    for (let value = 0; value <= 127; value++) history = turn(history, value, 1);
    expect(history.past).toHaveLength(1);
    const end = history.current;
    expect(end.tone.cutoff).toBe(2000);
    history = turn(history, 0, 2);
    expect(history.past).toHaveLength(2);
    history = moveHistory(history, "undo");
    expect(history.current).toBe(end);
    history = moveHistory(history, "undo");
    expect(history.current).toBe(initial);
    expect(moveHistory(history, "redo").current).toBe(end);
  });

  it("deshacer en medio de una ráfaga corta el grupo y descarta lo rehacible", () => {
    const edited = commitHistory(turn(createHistory(initial), 127, 1), { ...initial, bpm: 140 }, "tempo");
    const undone = moveHistory(edited, "undo");
    const next = turn(undone, 0, 1);
    expect(next.past).toHaveLength(2);
    expect(next.future).toEqual([]);
    expect(moveHistory(next, "undo").current).toBe(undone.current);
  });

  it("una edición del panel en el medio queda en su propia entrada", () => {
    let history = turn(createHistory(initial), 127, 1);
    history = commitHistory(history, { ...history.current, bpm: 140 }, "tempo");
    history = turn(history, 0, 1);
    expect(history.past.map((entry) => entry.label)).toEqual(["cambio por MIDI", "tempo", "cambio por MIDI"]);
  });

  it("no deja una entrada vacía si la ráfaga vuelve al punto de partida", () => {
    const moved = turn(createHistory(initial), 127, 1);
    const back = commitHistory(moved, { ...initial }, "cambio por MIDI", 1);
    expect(back.past).toEqual([]);
    expect(back.current).toBe(initial);
  });
});

describe("listenControlChange", () => {
  class FakeInput extends EventTarget {
    state: MIDIPortDeviceState = "connected";
    open = () => Promise.resolve(this);
    send(...data: number[]) {
      this.dispatchEvent(Object.assign(new Event("midimessage"), { data: new Uint8Array(data) }));
    }
  }
  function setup() {
    const first = new FakeInput();
    const inputs = new Map([["1", first]]);
    const access = Object.assign(new EventTarget(), { inputs });
    const received: [number, number][] = [];
    const stop = listenControlChange(access as unknown as MIDIAccess, (cc, value) => received.push([cc, value]));
    const change = () => access.dispatchEvent(new Event("statechange"));
    return { first, inputs, received, stop, change };
  }

  it("sigue las entradas que se enchufan y desenchufan, sin duplicar listeners", () => {
    const { first, inputs, received, change } = setup();
    const second = new FakeInput();
    inputs.set("2", second);
    change();
    change();
    first.send(0xb0, 74, 1);
    second.send(0xb1, 71, 2);
    expect(received).toEqual([[74, 1], [71, 2]]);

    first.state = "disconnected";
    change();
    first.send(0xb0, 74, 3);
    expect(received).toHaveLength(2);

    first.state = "connected";
    change();
    first.send(0xb0, 74, 4);
    expect(received.at(-1)).toEqual([74, 4]);
    expect(received).toHaveLength(3);
  });

  it("al cortar la escucha quita todos los listeners", () => {
    const { first, inputs, received, stop, change } = setup();
    stop();
    const late = new FakeInput();
    inputs.set("2", late);
    change();
    first.send(0xb0, 74, 1);
    late.send(0xb0, 74, 2);
    expect(received).toEqual([]);
  });
});
