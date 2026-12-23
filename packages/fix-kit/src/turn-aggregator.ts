const FILLERS = new Set(["um", "uh", "er", "ah", "hmm", "mm", "erm"]);
const CONJUNCTIONS = new Set(["and", "or", "but", "so", "because", "then"]);
const INCOMPLETE_TAILS = new Set([
  "i",
  "i'd",
  "id",
  "the",
  "a",
  "an",
  "to",
  "for",
  "my",
  "at",
  "on",
  "with",
  "of",
  "in",
  "need",
  "want",
  "like",
  "please",
]);

export const DEFAULT_TURN_HOLD_MS = 900;
export const DISFLUENT_TURN_HOLD_MS = 1400;

export type IncompleteReason =
  | "empty"
  | "trailing_filler"
  | "trailing_conjunction"
  | "incomplete_intent"
  | "partial_word"
  | "open_disfluency";

export interface IncompleteTurn {
  incomplete: boolean;
  reason?: IncompleteReason;
}

export interface AggregatorDecision {
  action: "hold" | "flush";
  text: string;
  held: boolean;
  holdMs: number;
  reason?: IncompleteReason;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9'\-\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function hasOpenDisfluency(text: string): boolean {
  const lower = text.toLowerCase();
  if (/\b([a-z]{1,3})-\1(?:-\1)*[a-z]*\b/.test(lower)) return true;
  if (/([a-z])\1{2,}/.test(lower)) return true;
  const tokens = tokenize(text);
  for (let i = 1; i < tokens.length; i += 1) {
    if (tokens[i] === tokens[i - 1]) return true;
  }
  return false;
}

/** True when a ConversationRelay final prompt looks unfinished. */
export function inspectTurnCompleteness(text: string): IncompleteTurn {
  const trimmed = text.trim();
  if (!trimmed) return { incomplete: true, reason: "empty" };
  if (/[a-z]-$/i.test(trimmed) || /-$/.test(trimmed)) {
    return { incomplete: true, reason: "partial_word" };
  }

  const tokens = tokenize(trimmed);
  if (tokens.length === 0) return { incomplete: true, reason: "empty" };
  const last = tokens[tokens.length - 1]!;

  if (FILLERS.has(last)) return { incomplete: true, reason: "trailing_filler" };
  if (CONJUNCTIONS.has(last)) return { incomplete: true, reason: "trailing_conjunction" };
  if (hasOpenDisfluency(trimmed) && tokens.length <= 3) {
    return { incomplete: true, reason: "open_disfluency" };
  }
  if (INCOMPLETE_TAILS.has(last) || last.endsWith("-")) {
    return { incomplete: true, reason: "incomplete_intent" };
  }
  return { incomplete: false };
}

export function looksIncompleteTurn(text: string): boolean {
  return inspectTurnCompleteness(text).incomplete;
}

/**
 * Deterministic buffer for split ConversationRelay finals.
 * Complete turns flush immediately. Incomplete turns wait for a continuation.
 */
export class TurnAggregator {
  private buffer = "";
  private held = false;

  constructor(
    private readonly holdMs = DEFAULT_TURN_HOLD_MS,
    private readonly disfluentHoldMs = DISFLUENT_TURN_HOLD_MS,
  ) {}

  ingest(text: string): AggregatorDecision {
    const incoming = text.trim();
    const combined = this.buffer ? `${this.buffer} ${incoming}`.trim() : incoming;
    const inspection = inspectTurnCompleteness(combined);

    if (inspection.incomplete) {
      this.buffer = combined;
      this.held = true;
      const holdMs =
        inspection.reason === "open_disfluency" || inspection.reason === "partial_word"
          ? this.disfluentHoldMs
          : this.holdMs;
      return {
        action: "hold",
        text: combined,
        held: true,
        holdMs,
        reason: inspection.reason,
      };
    }

    const held = this.held;
    this.buffer = "";
    this.held = false;
    return { action: "flush", text: combined, held, holdMs: 0 };
  }

  flush(): AggregatorDecision | undefined {
    if (!this.buffer) return undefined;
    const text = this.buffer;
    this.buffer = "";
    this.held = false;
    return { action: "flush", text, held: true, holdMs: 0 };
  }

  peek(): string {
    return this.buffer;
  }

  reset(): void {
    this.buffer = "";
    this.held = false;
  }
}
