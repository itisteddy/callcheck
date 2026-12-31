export type BenchmarkMode = "simulated" | "live_pstn";
export type StackId = "default" | "turn_detection" | "patient" | "adaptive";

export interface ConfidenceInterval {
  low: number;
  high: number;
}

export interface LabeledTurn {
  id: string;
  intendedText: string;
  startMs: number;
  eouMs: number;
  blockMs?: number;
  slots?: Record<string, string>;
}

export interface VirtualEvent {
  tMs: number;
  type: "prompt" | "agent_turn" | "config_switch" | "hangup" | "caller_eou";
  text?: string;
  turnId?: string;
  last?: boolean;
}

export interface AgentTraceEvent {
  tsMs: number;
  type: string;
  text?: string;
  name?: string;
  args?: Record<string, string>;
  result?: unknown;
  reason?: string;
  [key: string]: unknown;
}

export interface ScoredCallInput {
  callSid: string;
  stack: StackId;
  persona: string;
  scenario: string;
  turns: LabeledTurn[];
  virtualEvents: VirtualEvent[];
  agentEvents: AgentTraceEvent[];
  expectedSlots: Record<string, string>;
  transcript?: string;
}

export interface CallMetrics {
  prematureBargeIn: boolean;
  turnSplit: boolean;
  earlyHangup: boolean;
  turnCompletion: boolean;
  taskSuccess: boolean;
  slotAccuracy: number;
  responseLatencyMs: number | null;
  repromptCount: number;
  blockSurvived: boolean | null;
}

export interface ScoredCall {
  callSid: string;
  stack: StackId;
  persona: string;
  scenario: string;
  metrics: CallMetrics;
}

export interface MetricSet {
  prematureBargeInRate: number | null;
  turnSplitRate: number | null;
  silenceTimeoutRate: number | null;
  turnCompletion: number | null;
  taskSuccess: number | null;
  transcriptAccuracy: number | null;
  responseLatencyMs: number | null;
  repromptCount: number | null;
  slotAccuracy: number | null;
}

export interface ScorecardRow {
  id: string;
  stack: StackId;
  label: string;
  persona: string;
  scenario: string;
  n: number;
  metrics: MetricSet;
  ci95: ConfidenceInterval | null;
  status: "complete";
}

export interface PatiencePoint {
  stack: StackId;
  seconds: number;
  survivalRate: number | null;
  n: number;
  ci95: ConfidenceInterval | null;
}

export type LiveFailureStatus =
  | "failed"
  | "timeout"
  | "missing_trace"
  | "missing_audio"
  | "disallowed"
  | "budget_exhausted"
  | "cancelled";

export interface LiveFailure {
  callSid?: string;
  stack: StackId;
  persona: string;
  scenario: string;
  status: LiveFailureStatus;
  error?: string;
}

export interface BenchmarkReport {
  mode: BenchmarkMode;
  generatedAt: string;
  suite: string;
  calls: ScoredCall[];
  rows: ScorecardRow[];
  patienceCurve: PatiencePoint[];
  /** Honest record of cells that did not produce a scored live result. Never present on simulated reports as live. */
  failures?: LiveFailure[];
  detector?: {
    n: number;
    precision: number;
    recall: number;
    f1: number;
    truePositive: number;
    falsePositive: number;
    trueNegative: number;
    falseNegative: number;
    byPersona: Record<string, { n: number; precision: number; recall: number; positives: number }>;
  };
  headline?: Array<{
    stack: StackId;
    n: number;
    taskSuccess: number | null;
    turnSplitRate: number | null;
    prematureBargeInRate: number | null;
    fluentLatencyMs: number | null;
    fluentLatencyCostMs: number | null;
    ci95: ConfidenceInterval | null;
  }>;
  cost?: {
    estimatedUsd: number;
    spentUsd?: number;
    maxCostUsd: number | null;
    calls: number;
    plannedCalls?: number;
    completedCalls?: number;
    failedCalls?: number;
  };
}
