import type {
  AgentTraceEvent,
  LabeledTurn,
  ScoredCall,
  StackId,
  VirtualEvent,
} from "@callcheck/analyzer";
import { scoreCall } from "@callcheck/analyzer";
import type { LiveSessionResult, LiveTurnRecord } from "./live-session.js";
import type { Scenario } from "./personas.js";

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function assignTurnId(
  text: string | undefined,
  turns: LiveTurnRecord[],
  used: Set<string>,
): string | undefined {
  if (!text) return undefined;
  const needle = normalize(text);
  for (const turn of turns) {
    if (used.has(turn.id)) continue;
    const intended = normalize(turn.intendedText);
    if (
      needle.includes(intended) ||
      intended.includes(needle) ||
      intended.split(" ").some((token) => token.length > 2 && needle.includes(token))
    ) {
      used.add(turn.id);
      return turn.id;
    }
  }
  // Fall back to next unused turn in order.
  for (const turn of turns) {
    if (!used.has(turn.id)) {
      used.add(turn.id);
      return turn.id;
    }
  }
  return undefined;
}

/** Build analyzer virtual events from agent JSONL + caller turn timing. */
export function buildLiveVirtualEvents(
  agentEvents: AgentTraceEvent[],
  turns: LiveTurnRecord[],
): VirtualEvent[] {
  if (agentEvents.length === 0) return [];
  const origin = agentEvents[0]!.tsMs;
  const used = new Set<string>();
  const virtual: VirtualEvent[] = [];

  for (const event of agentEvents) {
    const tMs = Math.max(0, event.tsMs - origin);
    if (event.type === "prompt" || event.type === "partial") {
      const last = event.type === "prompt" || event.last === true;
      virtual.push({
        tMs,
        type: "prompt",
        text: typeof event.text === "string" ? event.text : undefined,
        last,
        turnId: last ? assignTurnId(typeof event.text === "string" ? event.text : undefined, turns, used) : undefined,
      });
      continue;
    }
    if (event.type === "agent_turn") {
      virtual.push({
        tMs,
        type: "agent_turn",
        text: typeof event.text === "string" ? event.text : undefined,
      });
      continue;
    }
    if (event.type === "config_switch") {
      virtual.push({ tMs, type: "config_switch", text: "patient" });
      continue;
    }
    if (event.type === "hangup") {
      virtual.push({ tMs, type: "hangup" });
    }
  }

  for (const turn of turns) {
    virtual.push({ tMs: turn.eouMs, type: "caller_eou", turnId: turn.id });
  }

  if (!virtual.some((event) => event.type === "hangup")) {
    const last = turns[turns.length - 1];
    virtual.push({ tMs: (last?.eouMs ?? 0) + 50, type: "hangup" });
  }

  return virtual.sort((a, b) => a.tMs - b.tMs);
}

export function labeledTurnsFromSession(turns: LiveTurnRecord[]): LabeledTurn[] {
  return turns.map((turn) => ({
    id: turn.id,
    intendedText: turn.intendedText,
    startMs: turn.startMs,
    eouMs: turn.eouMs,
    blockMs: turn.blockMs,
  }));
}

export function scoreLiveCall(options: {
  callSid: string;
  stack: StackId;
  persona: string;
  scenario: Scenario;
  session: LiveSessionResult | undefined;
  agentEvents: AgentTraceEvent[];
}): ScoredCall | { missingTrace: true; callSid: string } {
  if (!options.agentEvents.length) {
    return { missingTrace: true, callSid: options.callSid };
  }
  const turns = labeledTurnsFromSession(options.session?.turns ?? []);
  const virtualEvents = buildLiveVirtualEvents(options.agentEvents, options.session?.turns ?? []);
  return scoreCall({
    callSid: options.callSid,
    stack: options.stack,
    persona: options.persona,
    scenario: options.scenario.id,
    turns,
    virtualEvents,
    agentEvents: options.agentEvents,
    expectedSlots: options.scenario.expectedSlots,
  });
}
