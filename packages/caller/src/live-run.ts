import {
  buildReport,
  type AgentTraceEvent,
  type BenchmarkReport,
  type LiveFailure,
  type ScoredCall,
  type StackId,
} from "@callcheck/analyzer";
import { CALLCHECK_MODES, evaluateDetector, type CallCheckMode } from "@callcheck/fix-kit";
import fs from "node:fs";
import path from "node:path";
import { assertDestinationAllowed, loadDestinationAllowlist, normalizeE164 } from "./allowlist.js";
import { scoreLiveCall } from "./correlate.js";
import { BudgetTracker, estimateLiveCost } from "./cost.js";
import type { LiveSessionResult } from "./live-session.js";
import { createOutboundCall, waitForCallTerminal } from "./outbound.js";
import {
  PERSONA_IDS,
  SCENARIOS,
  type PersonaId,
  type Scenario,
} from "./personas.js";
import type { CallerServer } from "./server.js";

export interface LiveMatrixCell {
  mode: CallCheckMode;
  persona: PersonaId;
  scenario: Scenario;
}

export interface LiveRunOptions {
  cells: LiveMatrixCell[];
  accountSid: string;
  authToken: string;
  from: string;
  to: string;
  /** Base HTTPS URL for caller TwiML, e.g. https://caller.example/twiml */
  callerTwimlBaseUrl: string;
  callerAuthToken?: string;
  agentLogDir: string;
  callerServer?: CallerServer;
  maxCostUsd: number;
  maxCallSeconds?: number;
  maxRetries?: number;
  allowlist?: string[];
  fetchImpl?: typeof fetch;
  /** Delay after terminal call status before reading agent JSONL. */
  settleMs?: number;
  pollMs?: number;
  onCell?: (info: {
    cell: LiveMatrixCell;
    attempt: number;
    callSid?: string;
    status: string;
  }) => void;
}

export interface LiveRunResult {
  report: BenchmarkReport;
  scored: ScoredCall[];
  failures: LiveFailure[];
  spentUsd: number;
}

function readAgentTrace(logDir: string, callSid: string): AgentTraceEvent[] {
  const file = path.join(logDir, `${callSid}.jsonl`);
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as AgentTraceEvent);
}

function twimlUrlFor(
  base: string,
  cell: LiveMatrixCell,
  callerAuthToken: string | undefined,
): string {
  const url = new URL(base);
  url.searchParams.set("persona", cell.persona);
  url.searchParams.set("scenario", cell.scenario.id);
  url.searchParams.set("mode", cell.mode);
  if (callerAuthToken) url.searchParams.set("token", callerAuthToken);
  return url.toString();
}

function sessionFor(
  callerServer: CallerServer | undefined,
  callSid: string,
): LiveSessionResult | undefined {
  return callerServer?.sessions.get(callSid);
}

export function expandMatrix(options: {
  modes?: CallCheckMode[];
  personas?: PersonaId[];
  scenarios?: Scenario[];
  smoke?: boolean;
}): LiveMatrixCell[] {
  if (options.smoke) {
    return [
      {
        mode: options.modes?.[0] ?? "adaptive",
        persona: options.personas?.[0] ?? "fluent",
        scenario: options.scenarios?.[0] ?? SCENARIOS[0]!,
      },
    ];
  }
  const modes = options.modes ?? [...CALLCHECK_MODES];
  const personas = options.personas ?? [...PERSONA_IDS];
  const scenarios = options.scenarios ?? [...SCENARIOS];
  const cells: LiveMatrixCell[] = [];
  for (const scenario of scenarios) {
    for (const mode of modes) {
      for (const persona of personas) {
        cells.push({ mode, persona, scenario });
      }
    }
  }
  return cells;
}

/**
 * Run the live PSTN matrix (or a subset). Does not place calls when used with a fake fetchImpl in tests.
 * Never labels results as simulated.
 */
export async function runLiveMatrix(options: LiveRunOptions): Promise<LiveRunResult> {
  const allowlist = options.allowlist ?? loadDestinationAllowlist();
  const to = normalizeE164(options.to);
  assertDestinationAllowed(to, allowlist.map(normalizeE164));

  const planned = options.cells.length;
  const estimate = estimateLiveCost(planned);
  // Oversized matrices are allowed as partial runs: place what fits, record the rest as budget_exhausted.
  if (estimate.usd > options.maxCostUsd) {
    console.warn(
      `Estimated live cost $${estimate.usd.toFixed(2)} for ${planned} calls exceeds --max-cost-usd ${options.maxCostUsd}; stopping when the cap is reached.`,
    );
  }

  const budget = new BudgetTracker(options.maxCostUsd);
  const maxCallSeconds = options.maxCallSeconds ?? 120;
  const maxRetries = options.maxRetries ?? 1;
  const scored: ScoredCall[] = [];
  const failures: LiveFailure[] = [];

  for (const cell of options.cells) {
    if (!budget.canAffordNext()) {
      failures.push({
        stack: cell.mode as StackId,
        persona: cell.persona,
        scenario: cell.scenario.id,
        status: "budget_exhausted",
        error: `Spent $${budget.spentUsd.toFixed(4)} of $${options.maxCostUsd.toFixed(2)}`,
      });
      continue;
    }

    let lastError: string | undefined;
    let succeeded = false;

    for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
      if (!budget.canAffordNext()) {
        failures.push({
          stack: cell.mode as StackId,
          persona: cell.persona,
          scenario: cell.scenario.id,
          status: "budget_exhausted",
          error: `Spent $${budget.spentUsd.toFixed(4)} before retry`,
        });
        succeeded = true; // stop retrying this cell
        break;
      }

      try {
        budget.assertCanAffordNext();
        const placed = await createOutboundCall({
          accountSid: options.accountSid,
          authToken: options.authToken,
          from: options.from,
          to,
          twimlUrl: twimlUrlFor(options.callerTwimlBaseUrl, cell, options.callerAuthToken),
          timeoutSeconds: Math.min(60, maxCallSeconds),
          fetchImpl: options.fetchImpl,
        });
        options.onCell?.({ cell, attempt, callSid: placed.callSid, status: "placed" });

        const terminal = await waitForCallTerminal({
          accountSid: options.accountSid,
          authToken: options.authToken,
          callSid: placed.callSid,
          timeoutMs: maxCallSeconds * 1000,
          pollMs: options.pollMs ?? 1000,
          fetchImpl: options.fetchImpl,
          onTimeoutHangup: true,
        });
        budget.recordCall(terminal.duration && terminal.duration > 0 ? terminal.duration / 60 : undefined);

        if (options.settleMs) {
          await new Promise((resolve) => setTimeout(resolve, options.settleMs));
        }

        const session = sessionFor(options.callerServer, placed.callSid);
        if (session?.status === "missing_audio" || session?.missingTraceHint) {
          failures.push({
            callSid: placed.callSid,
            stack: cell.mode as StackId,
            persona: cell.persona,
            scenario: cell.scenario.id,
            status: "missing_audio",
            error: session.error ?? "Missing inbound agent audio",
          });
          succeeded = true;
          break;
        }
        if (terminal.timedOut || session?.status === "timeout") {
          failures.push({
            callSid: placed.callSid,
            stack: cell.mode as StackId,
            persona: cell.persona,
            scenario: cell.scenario.id,
            status: "timeout",
            error: session?.error ?? "Call timed out",
          });
          succeeded = true;
          break;
        }
        if (
          terminal.status === "failed" ||
          terminal.status === "busy" ||
          terminal.status === "no-answer" ||
          session?.status === "failed"
        ) {
          lastError = session?.error ?? `Twilio status ${terminal.status}`;
          options.onCell?.({ cell, attempt, callSid: placed.callSid, status: terminal.status });
          if (attempt <= maxRetries) continue;
          failures.push({
            callSid: placed.callSid,
            stack: cell.mode as StackId,
            persona: cell.persona,
            scenario: cell.scenario.id,
            status: "failed",
            error: lastError,
          });
          succeeded = true;
          break;
        }

        const agentEvents = readAgentTrace(options.agentLogDir, placed.callSid);
        const scoredOrMissing = scoreLiveCall({
          callSid: placed.callSid,
          stack: cell.mode as StackId,
          persona: cell.persona,
          scenario: cell.scenario,
          session,
          agentEvents,
        });
        if ("missingTrace" in scoredOrMissing) {
          failures.push({
            callSid: placed.callSid,
            stack: cell.mode as StackId,
            persona: cell.persona,
            scenario: cell.scenario.id,
            status: "missing_trace",
            error: `No agent JSONL at ${path.join(options.agentLogDir, `${placed.callSid}.jsonl`)}`,
          });
          succeeded = true;
          break;
        }
        scored.push(scoredOrMissing);
        options.onCell?.({ cell, attempt, callSid: placed.callSid, status: "scored" });
        succeeded = true;
        break;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
        if (/not on the allowlist|explicit allowlist/i.test(lastError)) {
          failures.push({
            stack: cell.mode as StackId,
            persona: cell.persona,
            scenario: cell.scenario.id,
            status: "disallowed",
            error: lastError,
          });
          succeeded = true;
          break;
        }
        if (/Budget exhausted/i.test(lastError)) {
          failures.push({
            stack: cell.mode as StackId,
            persona: cell.persona,
            scenario: cell.scenario.id,
            status: "budget_exhausted",
            error: lastError,
          });
          succeeded = true;
          break;
        }
        options.onCell?.({ cell, attempt, status: "error" });
        if (attempt <= maxRetries) continue;
        failures.push({
          stack: cell.mode as StackId,
          persona: cell.persona,
          scenario: cell.scenario.id,
          status: "failed",
          error: lastError,
        });
        succeeded = true;
      }
    }

    if (!succeeded && lastError) {
      failures.push({
        stack: cell.mode as StackId,
        persona: cell.persona,
        scenario: cell.scenario.id,
        status: "failed",
        error: lastError,
      });
    }
  }

  const detector = evaluateDetector();
  const report = buildReport(scored, {
    mode: "live_pstn",
    suite: "reschedule-pharmacy-live",
    detector,
    failures,
    cost: {
      estimatedUsd: estimate.usd,
      spentUsd: budget.spentUsd,
      maxCostUsd: options.maxCostUsd,
      calls: scored.length,
      plannedCalls: planned,
      completedCalls: budget.completedCalls,
      failedCalls: failures.length,
    },
  });

  return { report, scored, failures, spentUsd: budget.spentUsd };
}
