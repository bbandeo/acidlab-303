// Escalera de 4 polos tipo 303 en topología TPT (Zavalishin, The Art of VA Filter Design), sin Web Audio.

/** Realimentación máxima: queda apenas por debajo de la autooscilación, así el filtro siempre se apaga solo. */
export const K_MAX = 4;
const FEEDBACK_HP_HZ = 30;
/** Entre estas frecuencias de corte la resonancia afloja, hasta perder la parte `RESO_DROP`. */
const RESO_DROP_FROM_HZ = 3000;
const RESO_DROP_TO_HZ = 10000;
const RESO_DROP = 0.4;
/** Donde `x − x³/6` hace cumbre: más allá se queda plana. */
const SAT_LIMIT = Math.SQRT2;

export function saturate(x: number): number {
  const c = x > SAT_LIMIT ? SAT_LIMIT : x < -SAT_LIMIT ? -SAT_LIMIT : x;
  return c - c * c * c / 6;
}

/** Cada etapa satura corrida de su centro (asimetría); restar el valor en reposo la deja sin continua. */
const [B1, B2, B3, B4] = [0.12, -0.08, 0.1, -0.06] as const;
const [Z1, Z2, Z3, Z4] = [saturate(B1), saturate(B2), saturate(B3), saturate(B4)] as const;

/** Realimentación K para una resonancia 0–1 a la frecuencia de corte dada. */
export function feedback(resonance: number, cutoff: number): number {
  const x = Math.max(0, Math.min(1, (cutoff - RESO_DROP_FROM_HZ) / (RESO_DROP_TO_HZ - RESO_DROP_FROM_HZ)));
  // Curva rápida al principio: la parte de abajo de la perilla ya se escucha.
  return K_MAX * resonance * (2 - resonance) * (1 - RESO_DROP * x * x * (3 - 2 * x));
}

/** Ganancia G = g/(1+g) de un polo trapezoidal. */
const poleGain = (hz: number, sampleRate: number) => {
  const g = Math.tan(Math.PI * hz / sampleRate);
  return g / (1 + g);
};

/**
 * Cuatro polos en serie, el primero a `2·fc`, con paso-altos en la realimentación.
 * `sampleRate` es la frecuencia a la que se llama `process` (la sobremuestreada).
 */
export class Ladder {
  private s1 = 0;
  private s2 = 0;
  private s3 = 0;
  private s4 = 0;
  /** Estado del paso-altos de la realimentación. */
  private sh = 0;
  private g1 = 0;
  private g = 0;
  private k = 0;
  private readonly gh: number;

  constructor(private readonly sampleRate: number) {
    this.gh = poleGain(FEEDBACK_HP_HZ, sampleRate);
  }

  /** `cutoff` en Hz, menor que un cuarto de `sampleRate`; `resonance` de 0 a 1. */
  set(cutoff: number, resonance: number): void {
    this.g1 = poleGain(2 * cutoff, this.sampleRate);
    this.g = poleGain(cutoff, this.sampleRate);
    this.k = feedback(resonance, cutoff);
  }

  process(x: number): number {
    const { g1, g, gh } = this;
    // El lazo sin retardo se resuelve sobre el modelo lineal; la saturación entra después, etapa por etapa.
    const a = 1 - g;
    const gamma = g1 * g * g * g;
    const sigma = g * g * g * (1 - g1) * this.s1 + a * (g * g * this.s2 + g * this.s3 + this.s4);
    const k = this.k * (1 - gh);
    const u = (x - k * (sigma - this.sh)) / (1 + k * gamma);

    let v = (saturate(u + B1) - Z1 - this.s1) * g1;
    const y1 = v + this.s1;
    this.s1 = y1 + v;
    v = (saturate(y1 + B2) - Z2 - this.s2) * g;
    const y2 = v + this.s2;
    this.s2 = y2 + v;
    v = (saturate(y2 + B3) - Z3 - this.s3) * g;
    const y3 = v + this.s3;
    this.s3 = y3 + v;
    v = (saturate(y3 + B4) - Z4 - this.s4) * g;
    const y4 = v + this.s4;
    this.s4 = y4 + v;

    v = (y4 - this.sh) * gh;
    this.sh += 2 * v;
    return y4;
  }
}

/** Taps a cada lado del central en el filtro de media banda. */
const HALF = 15;
const RING = 32;
/** Coeficientes impares de un sinc con ventana de Blackman; los pares, salvo el central (0,5), son cero. */
const HALFBAND = (() => {
  const taps = Array.from({ length: (HALF + 1) / 2 }, (_, i) => {
    const n = 2 * i + 1;
    const w = Math.PI * n / (HALF + 1);
    return Math.sin(Math.PI * n / 2) / (Math.PI * n) * (0.42 + 0.5 * Math.cos(w) + 0.08 * Math.cos(2 * w));
  });
  // Ganancia unitaria en continua.
  const scale = 0.25 / taps.reduce((sum, t) => sum + t, 0);
  return Float64Array.from(taps, (t) => t * scale);
})();

/** Baja a la mitad la frecuencia de muestreo: entra un par de muestras y sale una. */
export class HalfbandDecimator {
  private readonly ring = new Float64Array(RING);
  private at = 0;

  process(first: number, second: number): number {
    const { ring } = this;
    ring[this.at] = first;
    ring[(this.at + 1) % RING] = second;
    this.at = (this.at + 2) % RING;
    const center = this.at + RING - 1 - HALF;
    let out = 0.5 * ring[center % RING]!;
    for (let i = 0; i < HALFBAND.length; i++) {
      const n = 2 * i + 1;
      out += HALFBAND[i]! * (ring[(center - n) % RING]! + ring[(center + n) % RING]!);
    }
    return out;
  }
}
