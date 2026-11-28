import { describe, expect, it } from "vitest";
import { wavFile } from "../src/io";
import { createProject } from "../src/project";
import { encodeWav, wavGain, type PcmSource } from "../src/wav";

function source(channels: number[][], sampleRate = 44100): PcmSource {
  return {
    numberOfChannels: channels.length, sampleRate, length: channels[0]!.length,
    getChannelData: (i) => Float32Array.from(channels[i]!),
  };
}

const bytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

describe("encodeWav", () => {
  it("escribe la cabecera RIFF/WAVE de PCM de 16 bits byte por byte", async () => {
    const blob = encodeWav(source([[0, 0, 0]]));
    expect(blob.type).toBe("audio/wav");
    expect([...(await bytes(blob)).slice(0, 44)]).toEqual([
      ...ascii("RIFF"), 42, 0, 0, 0, ...ascii("WAVE"),
      ...ascii("fmt "), 16, 0, 0, 0, 1, 0, 1, 0, // PCM, mono
      0x44, 0xac, 0, 0, // 44100 Hz
      0x88, 0x58, 1, 0, // 88200 bytes por segundo
      2, 0, 16, 0,
      ...ascii("data"), 6, 0, 0, 0,
    ]);
  });

  it("escala a 16 bits little-endian sin tocar el nivel dentro de ±1", async () => {
    const data = await bytes(encodeWav(source([[0, 1, -1, 0.5]])));
    const view = new DataView(data.buffer, 44);
    expect(data).toHaveLength(44 + 8);
    expect(Array.from({ length: 4 }, (_, i) => view.getInt16(2 * i, true))).toEqual([0, 32767, -32768, 16384]);
  });

  it("si un pico pasa de ±1 baja todo parejo en vez de recortar", async () => {
    const audio = source([[0.5, 2, 1.5], [-1, 0, -1.5]]);
    expect(wavGain(audio)).toBe(0.5);
    const view = new DataView((await bytes(encodeWav(audio))).buffer, 44);
    expect(Array.from({ length: 6 }, (_, i) => view.getInt16(2 * i, true))).toEqual([8192, -16384, 32767, 0, 24575, -24576]);
  });

  it("nunca sube el nivel", () => {
    expect(wavGain(source([[0.25, -0.5]]))).toBe(1);
    expect(wavGain(source([[0, 0]]))).toBe(1);
  });

  it("intercala los canales", async () => {
    const data = await bytes(encodeWav(source([[1, 0], [0, -1]], 48000)));
    const view = new DataView(data.buffer);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(28, true)).toBe(48000 * 4);
    expect(view.getUint16(32, true)).toBe(4);
    expect(Array.from({ length: 4 }, (_, i) => view.getInt16(44 + 2 * i, true))).toEqual([32767, 0, 0, -32768]);
  });
});

it("nombra el archivo por patrón o por banco", () => {
  const { bank } = createProject();
  const audio = source([[0]]);
  expect(wavFile(bank, audio, "B").name).toBe(`${bank.name}-B.wav`);
  expect(wavFile(bank, audio).name).toBe(`${bank.name}.wav`);
  expect(wavFile(bank, audio).type).toBe("audio/wav");
});
