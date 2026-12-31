import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  FRAME_SAMPLES,
  MULAW_SILENCE,
  SAMPLE_RATE,
  framesForDuration,
  linearToMulaw,
  silenceFrame,
} from "./mulaw.js";
import type { CallerTurn, Segment } from "./personas.js";

/** eSpeak NG is GPL-3.0-or-later; CallCheck shells out to the system binary and does not redistribute it. */
export const SPEECH_ENGINE = {
  name: "espeak-ng",
  license: "GPL-3.0-or-later",
  homepage: "https://github.com/espeak-ng/espeak-ng",
} as const;

const cache = new Map<string, Buffer[]>();

const DIGIT_WORDS: Record<string, string> = {
  "0": "zero",
  "1": "one",
  "2": "two",
  "3": "three",
  "4": "four",
  "5": "five",
  "6": "six",
  "7": "seven",
  "8": "eight",
  "9": "nine",
};

/** Expand codes so telephony STT hears spoken digits instead of "one thousand forty-two". */
export function speakableText(text: string): string {
  return text
    .replace(/\bREF-(\d{4})\b/gi, (_match, digits: string) => {
      return `reference ${[...digits].map((d) => DIGIT_WORDS[d] ?? d).join(" ")}`;
    })
    .replace(/\bRX-(\d{4})\b/gi, (_match, digits: string) => {
      return `prescription ${[...digits].map((d) => DIGIT_WORDS[d] ?? d).join(" ")}`;
    })
    .replace(/\b(\d{4})\b/g, (_match, digits: string) => {
      return [...digits].map((d) => DIGIT_WORDS[d] ?? d).join(" ");
    })
    .replace(/\bPM\b/gi, "P M")
    .replace(/\bAM\b/gi, "A M")
    .replace(/\s+/g, " ")
    .trim();
}

export function espeakAvailable(command = process.env.ESPEAK_NG_PATH ?? "espeak-ng"): boolean {
  const result = spawnSync(command, ["--version"], { encoding: "utf8" });
  return result.status === 0;
}

function pcm16leToMulawFrames(pcm: Buffer): Buffer[] {
  const frames: Buffer[] = [];
  const sampleCount = Math.floor(pcm.length / 2);
  for (let offset = 0; offset < sampleCount; offset += FRAME_SAMPLES) {
    const frame = Buffer.alloc(FRAME_SAMPLES, MULAW_SILENCE);
    const count = Math.min(FRAME_SAMPLES, sampleCount - offset);
    for (let i = 0; i < count; i += 1) {
      const sample = pcm.readInt16LE((offset + i) * 2);
      frame[i] = linearToMulaw(sample);
    }
    frames.push(frame);
  }
  if (frames.length === 0) frames.push(silenceFrame());
  return frames;
}

function synthesizeWithEspeak(text: string, options: { rate?: number; gap?: number } = {}): Buffer[] {
  const command = process.env.ESPEAK_NG_PATH ?? "espeak-ng";
  const rate = options.rate ?? 140;
  const gap = options.gap ?? 6;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "callcheck-tts-"));
  const wavPath = path.join(dir, "out.wav");
  try {
    const spoken = speakableText(text);
    const result = spawnSync(
      command,
      ["-v", "en-us", "-s", String(rate), "-g", String(gap), "-w", wavPath, spoken],
      { encoding: "utf8" },
    );
    if (result.status !== 0) {
      throw new Error(`espeak-ng failed: ${result.stderr || result.stdout || "unknown error"}`);
    }
    // Resample/convert via sox when available; otherwise parse WAV if already 8 kHz.
    const rawPath = path.join(dir, "out.s16");
    const sox = spawnSync(
      "sox",
      [wavPath, "-t", "raw", "-r", String(SAMPLE_RATE), "-c", "1", "-e", "signed", "-b", "16", rawPath],
      { encoding: "utf8" },
    );
    if (sox.status === 0 && fs.existsSync(rawPath)) {
      return pcm16leToMulawFrames(fs.readFileSync(rawPath));
    }
    const wav = fs.readFileSync(wavPath);
    // Minimal WAV PCM extract assuming espeak wrote PCM.
    const dataIndex = wav.indexOf(Buffer.from("data"));
    if (dataIndex < 0) throw new Error("espeak-ng WAV missing data chunk");
    const dataSize = wav.readUInt32LE(dataIndex + 4);
    const pcm = wav.subarray(dataIndex + 8, dataIndex + 8 + dataSize);
    // If not 8 kHz, refuse rather than play wrong-rate audio.
    const fmtIndex = wav.indexOf(Buffer.from("fmt "));
    const sampleRate = fmtIndex >= 0 ? wav.readUInt32LE(fmtIndex + 12) : 0;
    if (sampleRate !== SAMPLE_RATE) {
      throw new Error(
        `Need sox to resample espeak output (${sampleRate} Hz → ${SAMPLE_RATE} Hz). Install sox.`,
      );
    }
    return pcm16leToMulawFrames(pcm);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Formant-ish fallback used only when espeak-ng is unavailable (unit tests / offline CI).
 * Not claimed as production-intelligible; live runs should install espeak-ng.
 */
function synthesizeFallback(text: string): Buffer[] {
  const spoken = speakableText(text) || "hmm";
  const durationMs = Math.max(400, Math.min(8000, spoken.length * 70));
  const frames = framesForDuration(durationMs, "speech");
  // Morph the tone sequence with phoneme-dependent frequencies so it is not a single sinusoid.
  const freqs = [...spoken].map((ch) => 180 + (ch.charCodeAt(0) % 17) * 35);
  return frames.map((frame, index) => {
    const freq = freqs[index % freqs.length] ?? 220;
    const out = Buffer.alloc(FRAME_SAMPLES);
    for (let i = 0; i < FRAME_SAMPLES; i += 1) {
      const t = (index * FRAME_SAMPLES + i) / SAMPLE_RATE;
      const sample =
        Math.sin(2 * Math.PI * freq * t) * 4500 +
        Math.sin(2 * Math.PI * freq * 2.1 * t) * 1800 +
        Math.sin(2 * Math.PI * freq * 3.3 * t) * 700;
      out[i] = linearToMulaw(sample);
    }
    return out;
  });
}

export function synthesizeSegmentFrames(
  segment: Segment,
  options: { forceFallback?: boolean } = {},
): Buffer[] {
  if (segment.kind === "silence" || !segment.text.trim()) {
    return framesForDuration(segment.durationMs, "silence");
  }
  const rate = segment.kind === "prolongation" ? 110 : 140;
  const gap = segment.kind === "filler" ? 10 : 6;
  const key = `${segment.kind}|${rate}|${gap}|${segment.text}`;
  const cached = cache.get(key);
  if (cached) return cached.map((frame) => Buffer.from(frame));

  const useFallback = options.forceFallback || !espeakAvailable();
  const frames = useFallback
    ? synthesizeFallback(segment.text)
    : synthesizeWithEspeak(segment.text, { rate, gap });
  cache.set(key, frames);
  return frames.map((frame) => Buffer.from(frame));
}

/** Render a full caller turn as 20 ms μ-law frames (intelligible speech when espeak-ng is present). */
export function renderSpeechTurnFrames(
  turn: CallerTurn,
  options: { forceFallback?: boolean } = {},
): Buffer[] {
  return turn.segments.flatMap((segment) => synthesizeSegmentFrames(segment, options));
}

export function clearSpeechCache(): void {
  cache.clear();
}
