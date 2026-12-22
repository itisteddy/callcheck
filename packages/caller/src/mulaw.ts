const BIAS = 0x84;
const CLIP = 32635;

/** ITU-T G.711 μ-law encode of one 16-bit PCM sample. */
export function linearToMulaw(sample: number): number {
  let pcm = Math.max(-CLIP, Math.min(CLIP, Math.round(sample)));
  const sign = pcm < 0 ? 0x80 : 0;
  if (pcm < 0) pcm = -pcm;
  pcm += BIAS;
  let exponent = 7;
  for (let mask = 0x4000; (pcm & mask) === 0 && exponent > 0; mask >>= 1) {
    exponent -= 1;
  }
  const mantissa = (pcm >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

export function mulawToLinear(mulaw: number): number {
  const value = ~mulaw & 0xff;
  const sign = value & 0x80;
  const exponent = (value >> 4) & 0x07;
  const mantissa = value & 0x0f;
  let sample = ((mantissa << 3) + BIAS) << exponent;
  sample -= BIAS;
  return sign ? -sample : sample;
}

export const SAMPLE_RATE = 8000;
export const FRAME_MS = 20;
export const FRAME_SAMPLES = (SAMPLE_RATE * FRAME_MS) / 1000; // 160
export const MULAW_SILENCE = 0xff;

export function silenceFrame(): Buffer {
  return Buffer.alloc(FRAME_SAMPLES, MULAW_SILENCE);
}

export function toneFrame(frequencyHz: number, amplitude = 6000, phase = 0): Buffer {
  const frame = Buffer.alloc(FRAME_SAMPLES);
  for (let i = 0; i < FRAME_SAMPLES; i += 1) {
    const sample = Math.sin(2 * Math.PI * frequencyHz * ((phase + i) / SAMPLE_RATE)) * amplitude;
    frame[i] = linearToMulaw(sample);
  }
  return frame;
}

export function framesForDuration(durationMs: number, kind: "silence" | "speech"): Buffer[] {
  const count = Math.max(1, Math.round(durationMs / FRAME_MS));
  const frames: Buffer[] = [];
  for (let i = 0; i < count; i += 1) {
    frames.push(kind === "silence" ? silenceFrame() : toneFrame(220 + (i % 5) * 20, 5000, i * FRAME_SAMPLES));
  }
  return frames;
}

export function encodeMediaPayload(frame: Buffer): string {
  return frame.toString("base64");
}

export function decodeMediaPayload(payload: string): Buffer {
  return Buffer.from(payload, "base64");
}
