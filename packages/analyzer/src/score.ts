import { mean, rate, wilsonInterval } from "./stats.js";
import type {
  BenchmarkMode,
  BenchmarkReport,
  CallMetrics,
  LabeledTurn,
  MetricSet,
  PatiencePoint,
  ScoredCall,
  ScoredCallInput,
  ScorecardRow,
  StackId,
  VirtualEvent,
} from "./types.js";

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function promptsForTurn(events: VirtualEvent[], turn: LabeledTurn): VirtualEvent[] {
  return events.filter(
    (event) => event.type === "prompt" && event.last !== false && event.turnId === turn.id,
  );
}

function agentTurns(events: VirtualEvent[]): VirtualEvent[] {
  return events.filter((event) => event.type === "agent_turn");
}

export function scoreCall(input: ScoredCallInput): ScoredCall {
  const agents = agentTurns(input.virtualEvents);
  let prematureBargeIn = false;
  let turnSplit = false;
  let completedTurns = 0;
  const latencies: number[] = [];
  let blockSurvived: boolean | null = null;

  for (const turn of input.turns) {
    const prompts = promptsForTurn(input.virtualEvents, turn);
    if (prompts.length >= 2) turnSplit = true;

    const firstPrompt = prompts[0];
    const reply = agents.find((event) => firstPrompt && event.tMs >= firstPrompt.tMs);
    const heardFull =
      prompts.length === 1 &&
      normalize(prompts[0]?.text ?? "").includes(normalize(turn.intendedText));

    if (heardFull && reply && reply.tMs >= turn.eouMs) {
      completedTurns += 1;
      latencies.push(reply.tMs - turn.eouMs);
    }

    const barged = agents.some((event) => event.tMs > turn.startMs && event.tMs < turn.eouMs);
    if (barged) prematureBargeIn = true;

    if (turn.blockMs && turn.blockMs > 0) {
      blockSurvived = !barged && heardFull;
    }
  }

  const hangup = input.virtualEvents.find((event) => event.type === "hangup");
  const earlyHangup = Boolean(
    hangup &&
      input.turns.some(
        (turn) => (turn.blockMs ?? 0) > 0 && hangup.tMs > turn.startMs && hangup.tMs < turn.eouMs,
      ),
  );

  const completion = [...input.agentEvents]
    .reverse()
    .find(
      (event) =>
        event.type === "tool_call" &&
        (event.name === "reschedule_appointment" || event.name === "schedule_refill"),
    );
  const raw = completion?.result as Record<string, string> | undefined;
  const result: Record<string, string | undefined> | undefined = raw
    ? {
        ...raw,
        day: raw.day ?? raw.pickupDay,
        time: raw.time ?? raw.pickupTime,
        reference: raw.reference,
        rx: raw.rx,
      }
    : undefined;
  const taskSuccess = Boolean(
    result &&
      Object.entries(input.expectedSlots).every(([key, value]) => String(result[key] ?? "") === value),
  );

  const slotHits = Object.entries(input.expectedSlots).filter(([key, value]) => {
    if (!result) return false;
    return String(result[key] ?? "") === value;
  }).length;
  const slotAccuracy = Object.keys(input.expectedSlots).length
    ? Number((slotHits / Object.keys(input.expectedSlots).length).toFixed(4))
    : 0;

  const repromptCount = input.agentEvents.filter(
    (event) =>
      event.type === "agent_turn" &&
      typeof event.text === "string" &&
      /didn't catch|say it again|could not find/i.test(event.text),
  ).length;

  const metrics: CallMetrics = {
    prematureBargeIn,
    turnSplit,
    earlyHangup,
    turnCompletion: input.turns.length > 0 && completedTurns === input.turns.length,
    taskSuccess,
    slotAccuracy,
    responseLatencyMs: mean(latencies),
    repromptCount,
    blockSurvived,
  };

  return {
    callSid: input.callSid,
    stack: input.stack,
    persona: input.persona,
    scenario: input.scenario,
    metrics,
  };
}

function aggregate(calls: ScoredCall[], stack: StackId, persona: string, scenario: string): ScorecardRow {
  const n = calls.length;
  const barge = calls.filter((call) => call.metrics.prematureBargeIn).length;
  const splits = calls.filter((call) => call.metrics.turnSplit).length;
  const hangups = calls.filter((call) => call.metrics.earlyHangup).length;
  const completed = calls.filter((call) => call.metrics.turnCompletion).length;
  const success = calls.filter((call) => call.metrics.taskSuccess).length;
  const latencies = calls
    .map((call) => call.metrics.responseLatencyMs)
    .filter((value): value is number => value !== null);
  const slot = mean(calls.map((call) => call.metrics.slotAccuracy));
  const reprompts = mean(calls.map((call) => call.metrics.repromptCount));

  const metrics: MetricSet = {
    prematureBargeInRate: rate(barge, n),
    turnSplitRate: rate(splits, n),
    silenceTimeoutRate: rate(hangups, n),
    turnCompletion: rate(completed, n),
    taskSuccess: rate(success, n),
    transcriptAccuracy: slot,
    responseLatencyMs: mean(latencies),
    repromptCount: reprompts,
    slotAccuracy: slot,
  };

  return {
    id: `${stack}-${persona}-${scenario}`,
    stack,
    label: stack,
    persona,
    scenario,
    n,
    metrics,
    ci95: wilsonInterval(success, n),
    status: "complete",
  };
}

function headlineRows(calls: ScoredCall[]): NonNullable<BenchmarkReport["headline"]> {
  const stacks: StackId[] = ["default", "turn_detection", "patient", "adaptive"];
  const fluentDefault = mean(
    calls
      .filter((call) => call.stack === "default" && call.persona === "fluent")
      .map((call) => call.metrics.responseLatencyMs)
      .filter((value): value is number => value !== null),
  );
  return stacks.map((stack) => {
    const group = calls.filter((call) => call.stack === stack);
    const success = group.filter((call) => call.metrics.taskSuccess).length;
    const splits = group.filter((call) => call.metrics.turnSplit).length;
    const barge = group.filter((call) => call.metrics.prematureBargeIn).length;
    const fluentLatency = mean(
      group
        .filter((call) => call.persona === "fluent")
        .map((call) => call.metrics.responseLatencyMs)
        .filter((value): value is number => value !== null),
    );
    return {
      stack,
      n: group.length,
      taskSuccess: rate(success, group.length),
      turnSplitRate: rate(splits, group.length),
      prematureBargeInRate: rate(barge, group.length),
      fluentLatencyMs: fluentLatency,
      fluentLatencyCostMs:
        fluentLatency !== null && fluentDefault !== null
          ? Number((fluentLatency - fluentDefault).toFixed(2))
          : null,
      ci95: wilsonInterval(success, group.length),
    };
  });
}

export function buildReport(
  calls: ScoredCall[],
  options: {
    mode: BenchmarkMode;
    suite?: string;
    generatedAt?: string;
    detector?: BenchmarkReport["detector"];
    cost?: BenchmarkReport["cost"];
    failures?: BenchmarkReport["failures"];
  },
): BenchmarkReport {
  const groups = new Map<string, ScoredCall[]>();
  for (const call of calls) {
    const key = `${call.stack}|${call.persona}|${call.scenario}`;
    const list = groups.get(key) ?? [];
    list.push(call);
    groups.set(key, list);
  }

  const rows = [...groups.entries()].map(([key, group]) => {
    const [stack, persona, scenario] = key.split("|") as [StackId, string, string];
    return aggregate(group, stack, persona, scenario);
  });

  const stacks: StackId[] = ["default", "turn_detection", "patient", "adaptive"];
  const patienceCurve: PatiencePoint[] = [];
  for (const stack of stacks) {
    for (const seconds of [2, 3, 4, 5]) {
      const persona = `block-${seconds}s`;
      const group = calls.filter((call) => call.stack === stack && call.persona === persona);
      const survived = group.filter((call) => call.metrics.blockSurvived).length;
      patienceCurve.push({
        stack,
        seconds,
        survivalRate: rate(survived, group.length),
        n: group.length,
        ci95: wilsonInterval(survived, group.length),
      });
    }
  }

  return {
    mode: options.mode,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    suite: options.suite ?? "reschedule-core",
    calls,
    rows,
    patienceCurve,
    failures: options.failures,
    headline: headlineRows(calls),
    detector: options.detector,
    cost: options.cost,
  };
}
