import fs from "node:fs";
import path from "node:path";
import {
  FRAME_SAMPLES,
  MULAW_SILENCE,
  linearToMulaw,
  mulawToLinear,
} from "./mulaw.js";

export interface FixtureLoadOptions {
  /** Mix in line noise at this dBFS. Typical telephony floor is about -50. */
  noiseDbFs?: number;
  seed?: number;
}

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function dbFsToAmplitude(dbFs: number): number {
  return Math.round(32767 * 10 ** (dbFs / 20));
}

export function applyLineNoise(mulaw: Buffer, dbFs = -50, seed = 1): Buffer {
  const amplitude = dbFsToAmplitude(dbFs);
  const rand = mulberry32(seed);
  const out = Buffer.alloc(mulaw.length);
  for (let i = 0; i < mulaw.length; i += 1) {
    const noise = Math.round((rand() * 2 - 1) * amplitude);
    out[i] = linearToMulaw(mulawToLinear(mulaw[i]!) + noise);
  }
  return out;
}

export function framesFromMulaw(mulaw: Buffer): Buffer[] {
  const frames: Buffer[] = [];
  for (let offset = 0; offset < mulaw.length; offset += FRAME_SAMPLES) {
    const slice = mulaw.subarray(offset, offset + FRAME_SAMPLES);
    if (slice.length === FRAME_SAMPLES) {
      frames.push(Buffer.from(slice));
      continue;
    }
    const padded = Buffer.alloc(FRAME_SAMPLES, MULAW_SILENCE);
    slice.copy(padded);
    frames.push(padded);
  }
  return frames;
}

function readWavPcm16Mono8k(buffer: Buffer): Int16Array {
  if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("Expected a RIFF/WAVE file");
  }
  let offset = 12;
  let sampleRate = 0;
  let channels = 0;
  let bits = 0;
  let data: Buffer | undefined;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (id === "fmt ") {
      channels = buffer.readUInt16LE(start + 2);
      sampleRate = buffer.readUInt32LE(start + 4);
      bits = buffer.readUInt16LE(start + 14);
    } else if (id === "data") {
      data = buffer.subarray(start, start + size);
    }
    offset = start + size + (size % 2);
  }
  if (!data) throw new Error("WAV file missing data chunk");
  if (channels !== 1 || sampleRate !== 8000 || bits !== 16) {
    throw new Error("WAV fixtures must be 8 kHz mono 16-bit PCM");
  }
  const samples = new Int16Array(data.length / 2);
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = data.readInt16LE(i * 2);
  }
  return samples;
}

export function pcm16ToMulaw(samples: Int16Array): Buffer {
  const out = Buffer.alloc(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    out[i] = linearToMulaw(samples[i]!);
  }
  return out;
}

/** Load a .ulaw/.raw PCMU file or an 8 kHz mono PCM16 WAV and return 20 ms frames. */
export function loadAudioFixture(filePath: string, options: FixtureLoadOptions = {}): Buffer[] {
  const raw = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  let mulaw: Buffer;
  if (ext === ".wav") {
    mulaw = pcm16ToMulaw(readWavPcm16Mono8k(raw));
  } else if (ext === ".ulaw" || ext === ".raw" || ext === ".pcmu") {
    mulaw = raw;
  } else {
    throw new Error(`Unsupported fixture type ${ext}. Use .ulaw, .raw, .pcmu, or .wav`);
  }
  if (options.noiseDbFs !== undefined) {
    mulaw = applyLineNoise(mulaw, options.noiseDbFs, options.seed ?? 1);
  }
  return framesFromMulaw(mulaw);
}

export function writeMulawFixture(filePath: string, frames: Buffer[]): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, Buffer.concat(frames));
}
