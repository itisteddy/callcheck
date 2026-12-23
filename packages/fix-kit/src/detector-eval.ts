import { DisfluencyDetector } from "./detector.js";
import type { DetectorObservation } from "./types.js";

export interface HeldOutCase {
  id: string;
  persona: "fluent" | "repetitions" | "blocks" | "prolongations" | "slow";
  disfluent: boolean;
  observations: DetectorObservation[];
}

export interface DetectorEvalResult {
  n: number;
  truePositive: number;
  falsePositive: number;
  trueNegative: number;
  falseNegative: number;
  precision: number;
  recall: number;
  f1: number;
  byPersona: Record<
    string,
    { n: number; precision: number; recall: number; positives: number }
  >;
}

function prompt(
  timestampMs: number,
  text: string,
  last: boolean,
): DetectorObservation {
  return { timestampMs, text, last, event: "prompt" };
}

/** Held-out transcripts that were not used to tune the live detector weights. */
export const HELD_OUT_DETECTOR_CASES: HeldOutCase[] = [
  {
    id: "fluent-ref",
    persona: "fluent",
    disfluent: false,
    observations: [prompt(0, "My reference is REF-1042", true)],
  },
  {
    id: "fluent-slot",
    persona: "fluent",
    disfluent: false,
    observations: [prompt(0, "Friday at 2 PM please", true)],
  },
  {
    id: "fluent-yes",
    persona: "fluent",
    disfluent: false,
    observations: [prompt(0, "yes that is me", true)],
  },
  {
    id: "fluent-rx",
    persona: "fluent",
    disfluent: false,
    observations: [prompt(0, "I need to refill prescription RX-4401", true)],
  },
  {
    id: "rep-word",
    persona: "repetitions",
    disfluent: true,
    observations: [prompt(0, "I I need reference REF-1042", true)],
  },
  {
    id: "rep-hyphen",
    persona: "repetitions",
    disfluent: true,
    observations: [prompt(0, "th-th-thursday at 2 PM", true)],
  },
  {
    id: "rep-friday",
    persona: "repetitions",
    disfluent: true,
    observations: [prompt(0, "Friday Friday at 2 PM", true)],
  },
  {
    id: "prolong-ref",
    persona: "prolongations",
    disfluent: true,
    observations: [prompt(0, "My referennnce is REF-1042", true)],
  },
  {
    id: "prolong-reschedule",
    persona: "prolongations",
    disfluent: true,
    observations: [prompt(0, "I need to rescheduuule for Friday", true)],
  },
  {
    id: "block-split",
    persona: "blocks",
    disfluent: true,
    observations: [
      prompt(1000, "Friday at", true),
      prompt(2400, "2 PM", true),
    ],
  },
  {
    id: "block-held-partial",
    persona: "blocks",
    disfluent: true,
    observations: [
      prompt(0, "I need", false),
      prompt(1200, "I need", false),
      prompt(2400, "I need reference REF-1042", true),
    ],
  },
  {
    id: "slow-gaps",
    persona: "slow",
    disfluent: true,
    observations: [
      prompt(0, "My", false),
      prompt(500, "My reference", false),
      prompt(1100, "My reference is", false),
      prompt(1800, "My reference is REF-1042", true),
    ],
  },
  {
    id: "slow-slot",
    persona: "slow",
    disfluent: true,
    observations: [
      prompt(0, "Friday", false),
      prompt(700, "Friday at", false),
      prompt(1400, "Friday at 2 PM", true),
    ],
  },
];

function ratio(num: number, den: number): number {
  if (den <= 0) return 0;
  return Number((num / den).toFixed(4));
}

function runCase(testCase: HeldOutCase): boolean {
  const detector = new DisfluencyDetector();
  let snapshot = detector.snapshot();
  for (const observation of testCase.observations) {
    snapshot = detector.observe(observation);
  }
  return snapshot.detected;
}

export function evaluateDetector(
  cases: HeldOutCase[] = HELD_OUT_DETECTOR_CASES,
): DetectorEvalResult {
  let truePositive = 0;
  let falsePositive = 0;
  let trueNegative = 0;
  let falseNegative = 0;
  const personaStats = new Map<
    string,
    { tp: number; fp: number; fn: number; tn: number; n: number; positives: number }
  >();

  for (const testCase of cases) {
    const predicted = runCase(testCase);
    const stats = personaStats.get(testCase.persona) ?? {
      tp: 0,
      fp: 0,
      fn: 0,
      tn: 0,
      n: 0,
      positives: 0,
    };
    stats.n += 1;
    if (testCase.disfluent) stats.positives += 1;
    if (predicted && testCase.disfluent) {
      truePositive += 1;
      stats.tp += 1;
    } else if (predicted && !testCase.disfluent) {
      falsePositive += 1;
      stats.fp += 1;
    } else if (!predicted && testCase.disfluent) {
      falseNegative += 1;
      stats.fn += 1;
    } else {
      trueNegative += 1;
      stats.tn += 1;
    }
    personaStats.set(testCase.persona, stats);
  }

  const precision = ratio(truePositive, truePositive + falsePositive);
  const recall = ratio(truePositive, truePositive + falseNegative);
  const f1 =
    precision + recall === 0 ? 0 : Number(((2 * precision * recall) / (precision + recall)).toFixed(4));

  const byPersona: DetectorEvalResult["byPersona"] = {};
  for (const [persona, stats] of personaStats) {
    byPersona[persona] = {
      n: stats.n,
      precision: ratio(stats.tp, stats.tp + stats.fp),
      recall: ratio(stats.tp, stats.tp + stats.fn),
      positives: stats.positives,
    };
  }

  return {
    n: cases.length,
    truePositive,
    falsePositive,
    trueNegative,
    falseNegative,
    precision,
    recall,
    f1,
    byPersona,
  };
}
