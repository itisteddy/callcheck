import type {
  DetectorObservation,
  DetectorSnapshot,
  DisfluencySignal,
} from "./types.js";

const FILLERS = new Set(["um", "uh", "er", "ah", "hmm", "mm", "erm"]);
const INCOMPLETE_TAILS = new Set([
  "i",
  "i'd",
  "id",
  "the",
  "a",
  "to",
  "for",
  "my",
  "and",
  "or",
  "but",
  "at",
  "on",
  "um",
  "uh",
]);

const DETECTION_THRESHOLD = 1.0;
const SPLIT_TURN_WINDOW_MS = 1800;
const BLOCK_GAP_MS = 900;
const SLOW_GAP_MS = 400;
const SLOW_PARTIALS_NEEDED = 2;

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9'\-\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function detectRepetition(text: string): DisfluencySignal | undefined {
  const tokens = tokenize(text);
  for (let i = 1; i < tokens.length; i += 1) {
    const prev = tokens[i - 1]!;
    const current = tokens[i]!;
    if (prev === current && prev.length >= 1) {
      return {
        kind: "repetition",
        evidence: `${prev} ${current}`,
        weight: 1.2,
      };
    }
    if (current.includes("-")) {
      const parts = current.split("-").filter(Boolean);
      if (parts.length >= 2 && parts.every((part) => part === parts[0] || part.startsWith(parts[0]!))) {
        return {
          kind: "repetition",
          evidence: current,
          weight: 1.2,
        };
      }
    }
  }

  const stutter = text.toLowerCase().match(/\b([a-z]{1,3})-\1(?:-\1)*[a-z]*\b/);
  if (stutter) {
    return { kind: "repetition", evidence: stutter[0], weight: 1.2 };
  }
  return undefined;
}

function detectProlongation(text: string): DisfluencySignal | undefined {
  const match = text.toLowerCase().match(/([a-z])\1{2,}/);
  if (!match) return undefined;
  return {
    kind: "prolongation",
    evidence: match[0],
    weight: 1.1,
  };
}

function detectFillers(text: string): DisfluencySignal | undefined {
  const tokens = tokenize(text);
  const found = tokens.filter((token) => FILLERS.has(token));
  if (found.length === 0) return undefined;
  return {
    kind: "filler",
    evidence: found.join(" "),
    weight: found.length >= 2 ? 0.7 : 0.4,
  };
}

function looksIncomplete(text: string): boolean {
  const tokens = tokenize(text);
  if (tokens.length === 0) return false;
  const last = tokens[tokens.length - 1]!;
  if (INCOMPLETE_TAILS.has(last) || FILLERS.has(last)) return true;
  if (last.endsWith("-")) return true;
  return false;
}

/**
 * Stateful, deterministic detector for repetitions, prolongations, fillers,
 * mid-turn blocks, and split turns. Designed to run on ConversationRelay
 * partial and final `prompt` messages during a live call.
 */
export class DisfluencyDetector {
  private score = 0;
  private signals: DisfluencySignal[] = [];
  private switched = false;
  private lastFinalAt: number | undefined;
  private lastFinalText = "";
  private lastPartialAt: number | undefined;
  private lastPartialText = "";
  private speaking = false;
  private seenKinds = new Set<string>();
  private slowGaps = 0;

  observe(observation: DetectorObservation): DetectorSnapshot {
    if (observation.event === "speaker") {
      this.speaking = observation.text === "on" || observation.turnState === "start";
      if (!this.speaking && this.lastPartialAt !== undefined) {
        const gap = observation.timestampMs - this.lastPartialAt;
        if (gap >= BLOCK_GAP_MS && looksIncomplete(this.lastPartialText)) {
          this.addSignal({
            kind: "block",
            evidence: `silence ${gap}ms after "${this.lastPartialText}"`,
            weight: 0.8,
          });
        }
      }
      return this.snapshot();
    }

    const text = observation.text.trim();
    if (!text && observation.event === "prompt") {
      return this.snapshot();
    }

    const repetition = detectRepetition(text);
    if (repetition) this.addSignal(repetition);

    const prolongation = detectProlongation(text);
    if (prolongation) this.addSignal(prolongation);

    const fillers = detectFillers(text);
    if (fillers) this.addSignal(fillers);

    if (!observation.last) {
      if (
        this.lastPartialAt !== undefined &&
        observation.timestampMs - this.lastPartialAt >= BLOCK_GAP_MS &&
        text === this.lastPartialText
      ) {
        this.addSignal({
          kind: "block",
          evidence: `held partial "${text}"`,
          weight: 1.0,
        });
      } else if (
        this.lastPartialAt !== undefined &&
        observation.timestampMs - this.lastPartialAt >= SLOW_GAP_MS &&
        text !== this.lastPartialText
      ) {
        this.slowGaps += 1;
        this.addSignal({
          kind: "slow_speech",
          evidence: `partial gap ${observation.timestampMs - this.lastPartialAt}ms`,
          weight: this.slowGaps >= SLOW_PARTIALS_NEEDED ? 1.0 : 0.6,
        });
      }
      this.lastPartialAt = observation.timestampMs;
      this.lastPartialText = text;
      this.speaking = true;
      return this.snapshot();
    }

    if (
      this.lastFinalAt !== undefined &&
      observation.timestampMs - this.lastFinalAt <= SPLIT_TURN_WINDOW_MS &&
      looksIncomplete(this.lastFinalText)
    ) {
      this.addSignal({
        kind: "split_turn",
        evidence: `"${this.lastFinalText}" then "${text}"`,
        weight: 1.0,
      });
    } else if (looksIncomplete(text)) {
      this.addSignal({
        kind: "incomplete_turn",
        evidence: text,
        weight: 0.5,
      });
    }

    this.lastFinalAt = observation.timestampMs;
    this.lastFinalText = text;
    this.lastPartialAt = undefined;
    this.lastPartialText = "";
    this.speaking = false;
    this.slowGaps = 0;
    return this.snapshot();
  }

  markSwitched(): void {
    this.switched = true;
  }

  snapshot(): DetectorSnapshot {
    return {
      detected: this.score >= DETECTION_THRESHOLD,
      score: Number(this.score.toFixed(2)),
      signals: [...this.signals],
      switched: this.switched,
    };
  }

  private addSignal(signal: DisfluencySignal): void {
    const key = `${signal.kind}:${signal.evidence}`;
    if (this.seenKinds.has(key)) return;
    this.seenKinds.add(key);
    this.signals.push(signal);
    this.score += signal.weight;
  }
}

export function analyzeTranscript(text: string, timestampMs = 0): DetectorSnapshot {
  const detector = new DisfluencyDetector();
  return detector.observe({
    timestampMs,
    text,
    last: true,
    event: "prompt",
  });
}
