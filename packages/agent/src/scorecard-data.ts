import fs from "node:fs";

export interface ScorecardMetricSet {
  prematureBargeInRate: number | null;
  turnSplitRate: number | null;
  silenceTimeoutRate: number | null;
  turnCompletion: number | null;
  taskSuccess: number | null;
  transcriptAccuracy: number | null;
  responseLatencyMs: number | null;
  repromptCount: number | null;
  slotAccuracy?: number | null;
}

export interface ScorecardRow {
  id: string;
  stack: "default" | "turn_detection" | "patient" | "adaptive";
  label: string;
  persona: string;
  scenario: string;
  n: number;
  metrics: ScorecardMetricSet;
  ci95: { low: number; high: number } | null;
  status: "placeholder" | "complete";
}

export interface PatiencePoint {
  stack: ScorecardRow["stack"];
  seconds: number;
  survivalRate: number | null;
  n: number;
  ci95: { low: number; high: number } | null;
}

export interface ScorecardPayload {
  phase: number;
  source: "placeholder" | "simulated" | "live_pstn";
  generatedAt: string | null;
  rows: ScorecardRow[];
  patienceCurve: PatiencePoint[];
  headline?: unknown[];
  detector?: unknown;
  cost?: unknown;
  failures?: unknown[];
}

const EMPTY_METRICS: ScorecardMetricSet = {
  prematureBargeInRate: null,
  turnSplitRate: null,
  silenceTimeoutRate: null,
  turnCompletion: null,
  taskSuccess: null,
  transcriptAccuracy: null,
  responseLatencyMs: null,
  repromptCount: null,
  slotAccuracy: null,
};

export function placeholderScorecard(): ScorecardRow[] {
  const stacks: Array<ScorecardRow["stack"]> = [
    "default",
    "turn_detection",
    "patient",
    "adaptive",
  ];
  return stacks.map((stack) => ({
    id: `${stack}-reschedule-fluent`,
    stack,
    label: stack,
    persona: "fluent-control",
    scenario: "appointment-reschedule",
    n: 0,
    metrics: { ...EMPTY_METRICS },
    ci95: null,
    status: "placeholder",
  }));
}

export function loadScorecardPayload(benchmarkPath: string): ScorecardPayload {
  if (benchmarkPath && fs.existsSync(benchmarkPath)) {
    const parsed = JSON.parse(fs.readFileSync(benchmarkPath, "utf8")) as {
      mode?: "simulated" | "live_pstn";
      generatedAt?: string;
      rows?: ScorecardRow[];
      patienceCurve?: PatiencePoint[];
      headline?: unknown[];
      detector?: unknown;
      cost?: unknown;
      failures?: unknown[];
    };
    if (parsed.rows && parsed.rows.length > 0) {
      return {
        phase: 3,
        source: parsed.mode === "live_pstn" ? "live_pstn" : "simulated",
        generatedAt: parsed.generatedAt ?? null,
        rows: parsed.rows,
        patienceCurve: parsed.patienceCurve ?? [],
        headline: parsed.headline ?? [],
        detector: parsed.detector,
        cost: parsed.cost,
        failures: parsed.failures ?? [],
      };
    }
  }
  return {
    phase: 3,
    source: "placeholder",
    generatedAt: null,
    rows: placeholderScorecard(),
    patienceCurve: [],
  };
}
