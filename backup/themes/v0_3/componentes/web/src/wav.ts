// WAV (RIFF) PCM de 16 bits a partir del audio ya renderizado.

/** Lo que se usa de un AudioBuffer. */
export type PcmSource = Pick<AudioBuffer, "numberOfChannels" | "sampleRate" | "length" | "getChannelData">;

const HEADER_BYTES = 44;
const BYTES_PER_SAMPLE = 2;

/**
 * Ganancia con la que entra el audio al archivo: 1, o menos si algún pico pasa de ±1.
 * Es pareja para todo el audio y todos los canales; nunca sube el nivel.
 */
export function wavGain(audio: PcmSource): number {
  let peak = 1;
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    for (const sample of audio.getChannelData(channel)) peak = Math.max(peak, Math.abs(sample));
  }
  return 1 / peak;
}

export function encodeWav(audio: PcmSource): Blob {
  const { numberOfChannels: channels, sampleRate, length } = audio;
  const frame = channels * BYTES_PER_SAMPLE;
  const dataBytes = length * frame;
  const view = new DataView(new ArrayBuffer(HEADER_BYTES + dataBytes));
  const text = (at: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(at + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, HEADER_BYTES - 8 + dataBytes, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true); // largo del bloque fmt
  view.setUint16(20, 1, true); // PCM entero
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * frame, true);
  view.setUint16(32, frame, true);
  view.setUint16(34, 8 * BYTES_PER_SAMPLE, true);
  text(36, "data");
  view.setUint32(40, dataBytes, true);
  const gain = wavGain(audio);
  for (let channel = 0; channel < channels; channel++) {
    const samples = audio.getChannelData(channel);
    for (let i = 0; i < length; i++) {
      // El límite solo ataja el redondeo: con la ganancia ya no queda nada fuera de ±1.
      const sample = Math.max(-1, Math.min(1, samples[i]! * gain));
      view.setInt16(HEADER_BYTES + i * frame + channel * BYTES_PER_SAMPLE, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
    }
  }
  return new Blob([view.buffer], { type: "audio/wav" });
}
