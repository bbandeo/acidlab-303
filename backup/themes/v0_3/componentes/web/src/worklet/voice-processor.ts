// AudioWorklet de la voz: solo conecta el reloj y los mensajes con la clase `Voice`.

import { Voice, VOICE_PROCESSOR, type VoiceMessage } from "../dsp/voice";

// El alcance del worklet no figura en la librería DOM de TypeScript.
declare const sampleRate: number;
declare const currentFrame: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

class VoiceProcessor extends AudioWorkletProcessor {
  private voice = new Voice(sampleRate);

  /** El render offline entrega todo en `processorOptions`: así está antes de la primera muestra. */
  constructor(options?: { processorOptions?: { messages?: VoiceMessage[] } }) {
    super();
    for (const message of options?.processorOptions?.messages ?? []) this.voice.receive(message);
    this.port.onmessage = (event: MessageEvent<VoiceMessage>) => this.voice.receive(event.data);
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0]?.[0];
    if (out) this.voice.render(out, currentFrame);
    return true;
  }
}

registerProcessor(VOICE_PROCESSOR, VoiceProcessor);
