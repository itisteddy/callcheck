export interface ScorecardMetricSet {
  prematureBargeInRate: number | null;
  turnSplitRate: number | null;
  silenceTimeoutRate: number | null;
  turnCompletion: number | null;
  taskSuccess: number | null;
  transcriptAccuracy: number | null;
  responseLatencyMs: number | null;
  repromptCount: number | null;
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

const EMPTY_METRICS: ScorecardMetricSet = {
  prematureBargeInRate: null,
  turnSplitRate: null,
  silenceTimeoutRate: null,
  turnCompletion: null,
  taskSuccess: null,
  transcriptAccuracy: null,
  responseLatencyMs: null,
  repromptCount: null,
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
