// Envolventes de la voz, muestra a muestra y sin Web Audio.

export const AMP_ATTACK_S = 0.001;
export const AMP_RELEASE_S = 0.016;
const ACCENT_CAP_S = 0.08;
const ACCENT_SMOOTH_S = 0.004;
/** Carga máxima del capacitor, en acentos sueltos. */
const ACCENT_MAX = 2;
/** Curvatura de la envolvente del filtro: cae rápido al principio y llega a cero al final de su duración. */
const FILTER_POWER = 3;

/** Volumen: ataque y caída fijos; entre medio sostiene mientras el gate está abierto. */
export class AmpEnvelope {
  gate = false;
  level = 0;
  private readonly up: number;
  private readonly down: number;

  constructor(sampleRate: number) {
    this.up = 1 / (AMP_ATTACK_S * sampleRate);
    this.down = 1 / (AMP_RELEASE_S * sampleRate);
  }

  /** Ataca desde el nivel en que esté: un reataque sobre una nota que se apaga no chasquea. */
  next(): number {
    this.level = this.gate ? Math.min(1, this.level + this.up) : Math.max(0, this.level - this.down);
    return this.level;
  }
}

/** Filtro: de 1 a 0 siguiendo una potencia, a lo largo de la duración que se le pida en cada muestra. */
export class FilterEnvelope {
  private phase = 1;

  constructor(private readonly sampleRate: number) {}

  trigger(): void {
    this.phase = 0;
  }

  /** La duración (en segundos) puede cambiar en plena nota: se conserva la fase. */
  next(duration: number): number {
    if (this.phase >= 1) return 0;
    const value = (1 - this.phase) ** FILTER_POWER;
    this.phase += 1 / (duration * this.sampleRate);
    return value;
  }
}

/**
 * Acento acumulativo, como el capacitor del 303: cada nota acentuada le suma carga, que se pierde de a poco,
 * y un paso-bajos redondea la subida. Acentos seguidos se apilan. Un acento suelto llega a 1.
 */
export class AccentCircuit {
  private charge = 0;
  private smooth = 0;
  private readonly keep: number;
  private readonly follow: number;
  private readonly scale: number;

  constructor(sampleRate: number) {
    this.keep = Math.exp(-1 / (ACCENT_CAP_S * sampleRate));
    this.follow = 1 - Math.exp(-1 / (ACCENT_SMOOTH_S * sampleRate));
    // Pico de la respuesta continua a una carga unitaria, para normalizarlo.
    const ratio = ACCENT_CAP_S / (ACCENT_CAP_S - ACCENT_SMOOTH_S);
    const at = ratio * ACCENT_SMOOTH_S * Math.log(ACCENT_CAP_S / ACCENT_SMOOTH_S);
    this.scale = 1 / (ratio * (Math.exp(-at / ACCENT_CAP_S) - Math.exp(-at / ACCENT_SMOOTH_S)));
  }

  trigger(): void {
    this.charge = Math.min(ACCENT_MAX, this.charge + 1);
  }

  next(): number {
    this.smooth += (this.charge - this.smooth) * this.follow;
    this.charge *= this.keep;
    // Sin esto las colas exponenciales terminan en números subnormales, que son lentos.
    if (this.charge < 1e-9) this.charge = 0;
    return this.smooth * this.scale;
  }
}
