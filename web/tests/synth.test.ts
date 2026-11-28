import { expect, it } from "vitest";
import { DEFAULT_TONE } from "../src/project";
import { noteEnvelope, driveCurve, driveLevels, volumeGain, vcaCurve, vcaLevels, filterDepths, postHpHz, resoComp, slideTimeConstant } from "../src/synth";

it("uses legacy attacks at migration values and preserves unaccented amplitude", () => {
  expect(noteEnvelope(DEFAULT_TONE, false)).toEqual({ peak: 0.55, excursion: 2400, decay: 0.12 });
  expect(noteEnvelope(DEFAULT_TONE, true)).toEqual({ peak: 0.9, excursion: 4800, decay: 0.06 });
  const tone = { ...DEFAULT_TONE, envelope: 0, accent: 0, decay: 90 };
  expect(noteEnvelope(tone, true).peak).toEqual(noteEnvelope(tone, false).peak);
  expect(noteEnvelope(tone, false).excursion).toBe(0);
  expect(noteEnvelope(tone, false).decay).toBeGreaterThan(0.12);
});

it("limita el barrido del filtro a 8 kHz", () => {
  for (const cutoff of [150, 500, 2000]) {
    for (const accented of [false, true]) {
      const { excursion } = noteEnvelope({ ...DEFAULT_TONE, cutoff, envelope: 100 }, accented);
      expect(cutoff * 2 ** (excursion / 1200)).toBeLessThanOrEqual(8000.001);
    }
  }
  expect(noteEnvelope({ ...DEFAULT_TONE, cutoff: 150, envelope: 25 }, true).excursion).toBe(2400);
  expect(noteEnvelope({ ...DEFAULT_TONE, cutoff: 2000 }, true).excursion).toBeCloseTo(2400);
});

it("ata el paso-altos y la compensación de volumen a la resonancia", () => {
  const at = (resonance: number) => ({ ...DEFAULT_TONE, resonance });
  expect(postHpHz(at(0))).toBe(30);
  expect(postHpHz(at(15))).toBe(85);
  expect(postHpHz(at(30))).toBe(250);
  expect(resoComp(at(0))).toBe(1);
  expect(resoComp(at(30))).toBeCloseTo(1.35);
});

it("satura el VCA de forma asimétrica y sin continua en reposo", () => {
  const curve = vcaCurve();
  expect(curve[1024]).toBeCloseTo(0);
  expect(Math.abs(curve[0]!)).toBeGreaterThan(curve.at(-1)! + 0.1);
  expect(curve.every((y, i) => i === 0 || y > curve[i - 1]!)).toBe(true);
});

it("conserva el acento de volumen al pasar por la saturación del VCA", () => {
  const curve = vcaCurve();
  const { input, output } = vcaLevels();
  // Interpola entre puntos de la curva, como el WaveShaper.
  const shape = (x: number) => {
    const pos = 1024 + 1024 * x * input;
    const i = Math.floor(pos);
    return (curve[i]! + (curve[i + 1]! - curve[i]!) * (pos - i)) * output;
  };
  // Señal chica: la etapa no cambia el nivel.
  expect(shape(0.2) / 0.2).toBeCloseTo(1, 1);
  // Picos típicos del filtro resonado (~2) por la ganancia del VCA, con Accent al máximo.
  const at = (accented: boolean) => shape(2 * noteEnvelope({ ...DEFAULT_TONE, accent: 50 }, accented).peak);
  const dry = 20 * Math.log10(0.9 / 0.55);
  expect(20 * Math.log10(at(true) / at(false))).toBeGreaterThan(dry - 1);
});

it("reparte el barrido en base y acento sin pasar el techo al mover perillas", () => {
  for (const cutoff of [150, 500, 2000]) {
    for (const envelope of [0, 25, 100]) {
      const tone = { ...DEFAULT_TONE, cutoff, envelope };
      const { base, accent } = filterDepths(tone);
      expect(base).toBe(noteEnvelope(tone, false).excursion);
      expect(accent).toBeGreaterThanOrEqual(0);
      expect(base + accent).toBe(noteEnvelope(tone, true).excursion);
      expect(cutoff * 2 ** ((base + accent) / 1200)).toBeLessThanOrEqual(8000.001);
    }
  }
});

it("varies the compensated saturation curve while retaining symmetry", () => {
  const gentle = driveLevels(10);
  const hot = driveLevels(90);
  expect(hot.input).toBeGreaterThan(gentle.input);
  expect(hot.output).toBeLessThan(gentle.output);
  const curve = driveCurve();
  expect(curve[0]).toBeCloseTo(-curve.at(-1)!);
  expect(curve[1024]).toBe(0);
});

it("keeps the previous output level at the default volume", () => {
  expect(volumeGain(70)).toBeCloseTo(0.98);
  expect(volumeGain(0)).toBe(0);
});

it("completa el 99 % del glide en el tiempo de la perilla Slide", () => {
  for (const slide of [20, 60, 200]) {
    const tau = slideTimeConstant({ ...DEFAULT_TONE, slide });
    expect(1 - Math.exp(-slide / 1000 / tau)).toBeCloseTo(0.99, 2);
  }
});
