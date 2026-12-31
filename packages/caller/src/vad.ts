import { MULAW_SILENCE, mulawToLinear } from "./mulaw.js";

export interface VadOptions {
  /** Absolute PCM amplitude below which a sample counts as quiet. */
  silenceThreshold?: number;
  /** Fraction of samples that must exceed the threshold for a frame to count as speech. */
  speechRatio?: number;
}

export function frameEnergy(frame: Buffer): number {
  let sum = 0;
  for (const byte of frame) {
    const sample = mulawToLinear(byte);
    sum += sample * sample;
  }
  return sum / Math.max(1, frame.length);
}

/** Energy-based VAD for 20 ms μ-law frames. */
export function isSpeechFrame(frame: Buffer, options: VadOptions = {}): boolean {
  const silenceThreshold = options.silenceThreshold ?? 400;
  const speechRatio = options.speechRatio ?? 0.08;
  let voiced = 0;
  for (const byte of frame) {
    if (byte === MULAW_SILENCE) continue;
    if (Math.abs(mulawToLinear(byte)) >= silenceThreshold) voiced += 1;
  }
  return voiced / frame.length >= speechRatio;
}

/**
 * Track inbound agent audio: speech → silence transitions mark end-of-utterance.
 */
export class TurnVad {
  private speechMs = 0;
  private silenceMs = 0;
  private everSpoke = false;
  private finished = false;

  constructor(
    private readonly options: {
      frameMs?: number;
      minSpeechMs?: number;
      endSilenceMs?: number;
      vad?: VadOptions;
    } = {},
  ) {}

  reset(): void {
    this.speechMs = 0;
    this.silenceMs = 0;
    this.everSpoke = false;
    this.finished = false;
  }

  push(frame: Buffer): { speaking: boolean; ended: boolean } {
    if (this.finished) return { speaking: false, ended: true };
    const frameMs = this.options.frameMs ?? 20;
    const speaking = isSpeechFrame(frame, this.options.vad);
    if (speaking) {
      this.speechMs += frameMs;
      this.silenceMs = 0;
      if (this.speechMs >= (this.options.minSpeechMs ?? 120)) this.everSpoke = true;
      return { speaking: true, ended: false };
    }
    if (!this.everSpoke) return { speaking: false, ended: false };
    this.silenceMs += frameMs;
    if (this.silenceMs >= (this.options.endSilenceMs ?? 700)) {
      this.finished = true;
      return { speaking: false, ended: true };
    }
    return { speaking: false, ended: false };
  }

  get heardSpeech(): boolean {
    return this.everSpoke;
  }
}
