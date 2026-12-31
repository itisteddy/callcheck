import { bookingStore, pharmacyStore, startServer, type RunningServer } from "@callcheck/agent";
import {
  scoreCall,
  type AgentTraceEvent,
  type LabeledTurn,
  type ScoredCall,
  type StackId,
  type VirtualEvent,
} from "@callcheck/analyzer";
import { CALLCHECK_MODES, type CallCheckMode } from "@callcheck/fix-kit";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { playFrames } from "./media-stream.js";
import {
  holdProfileFor,
  PERSONA_IDS,
  renderTurnFrames,
  RESCHEDULE_SCENARIO,
  SCENARIOS,
  turnDurationMs,
  type CallerTurn,
  type PersonaId,
  type Scenario,
} from "./personas.js";

class Inbox {
  private readonly queue: Record<string, unknown>[] = [];
  private waiter:
    | { resolve: (message: Record<string, unknown>) => void; timer: NodeJS.Timeout }
    | undefined;

  constructor(socket: WebSocket) {
    socket.on("message", (data) => {
      const message = JSON.parse(String(data)) as Record<string, unknown>;
      if (this.waiter) {
        const waiter = this.waiter;
        this.waiter = undefined;
        clearTimeout(waiter.timer);
        waiter.resolve(message);
        return;
      }
      this.queue.push(message);
    });
  }

  next(timeoutMs = 6000): Promise<Record<string, unknown>> {
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiter = undefined;
        reject(new Error("Timed out waiting for CallCheck Line"));
      }, timeoutMs);
      this.waiter = { resolve, timer };
    });
  }

  async collectUntil(
    predicate: (message: Record<string, unknown>) => boolean,
  ): Promise<Record<string, unknown>[]> {
    const messages: Record<string, unknown>[] = [];
    while (true) {
      const message = await this.next();
      messages.push(message);
      if (predicate(message)) return messages;
    }
  }
}

export interface DryRunOptions {
  modes?: CallCheckMode[];
  personas?: PersonaId[];
  scenarios?: Scenario[];
  repeats?: number;
  logDir?: string;
}

export interface DryRunCall {
  scored: ScoredCall;
  callSid: string;
}

function patientConfig(message: Record<string, unknown>): boolean {
  if (message.type !== "config") return false;
  const session = message.session as Record<string, unknown> | undefined;
  return session?.turnDetection === true && Number(session.turnMinSilence ?? 0) >= 1000;
}

async function connect(port: number): Promise<{ socket: WebSocket; inbox: Inbox }> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const inbox = new Inbox(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", reject);
  });
  return { socket, inbox };
}

async function awaitAgentReply(
  inbox: Inbox,
  virtualEvents: VirtualEvent[],
  clock: { tMs: number },
): Promise<boolean> {
  let sawPatient = false;
  const messages = await inbox.collectUntil((message) => message.type === "text" || message.type === "end");
  for (const message of messages) {
    if (patientConfig(message)) {
      sawPatient = true;
      virtualEvents.push({ tMs: clock.tMs, type: "config_switch", text: "patient" });
    }
    if (message.type === "text") {
      clock.tMs += 80;
      virtualEvents.push({
        tMs: clock.tMs,
        type: "agent_turn",
        text: String(message.token ?? ""),
      });
    }
  }
  return sawPatient;
}

async function playTurn(
  turn: CallerTurn,
  mode: CallCheckMode,
  patientActive: boolean,
  socket: WebSocket,
  inbox: Inbox,
  clock: { tMs: number },
  virtualEvents: VirtualEvent[],
  labeled: LabeledTurn[],
): Promise<boolean> {
  const profile = holdProfileFor(mode, patientActive);
  const startMs = clock.tMs;
  let spoken = "";
  let switched = patientActive;

  // Exercise the same PCMU frame path the live Media Stream uses.
  // Dry-run drives the Line with text prompts; audio uses the fast fallback synthesizer.
  const frames = renderTurnFrames(turn, { forceFallback: true });
  await playFrames({ send: () => undefined }, "MZ-DRY", frames, { realtime: false });

  for (const segment of turn.segments) {
    if (segment.kind === "silence" && segment.durationMs > profile.holdMs && spoken) {
      clock.tMs += profile.holdMs;
      socket.send(
        JSON.stringify({
          type: "prompt",
          voicePrompt: spoken,
          last: true,
          lang: "en-US",
          turnState: "end",
        }),
      );
      virtualEvents.push({
        tMs: clock.tMs,
        type: "prompt",
        turnId: turn.id,
        text: spoken,
        last: true,
      });
      switched = (await awaitAgentReply(inbox, virtualEvents, clock)) || switched;
      socket.send(JSON.stringify({ type: "info", name: "agentSpeaking", value: "off" }));
      const index = turn.segments.indexOf(segment);
      const elapsed = turn.segments
        .slice(0, index + 1)
        .reduce((sum, item) => sum + item.durationMs, 0);
      clock.tMs = startMs + elapsed;
      spoken = "";
      continue;
    }

    clock.tMs += segment.durationMs;
    if (segment.text) {
      spoken = spoken ? `${spoken} ${segment.text}` : segment.text;
      socket.send(
        JSON.stringify({
          type: "prompt",
          voicePrompt: spoken,
          last: false,
          lang: "en-US",
          turnState: "interim",
        }),
      );
      virtualEvents.push({
        tMs: clock.tMs,
        type: "prompt",
        turnId: turn.id,
        text: spoken,
        last: false,
      });
    }
  }

  clock.tMs += profile.tailMs;
  const finalText = spoken || turn.intendedText;
  socket.send(
    JSON.stringify({
      type: "prompt",
      voicePrompt: finalText,
      last: true,
      lang: "en-US",
      turnState: "end",
    }),
  );
  virtualEvents.push({
    tMs: clock.tMs,
    type: "prompt",
    turnId: turn.id,
    text: finalText,
    last: true,
  });
  virtualEvents.push({ tMs: startMs + turnDurationMs(turn), type: "caller_eou", turnId: turn.id });
  switched = (await awaitAgentReply(inbox, virtualEvents, clock)) || switched;
  socket.send(JSON.stringify({ type: "info", name: "agentSpeaking", value: "off" }));

  labeled.push({
    id: turn.id,
    intendedText: turn.intendedText,
    startMs,
    eouMs: startMs + turnDurationMs(turn),
    blockMs: turn.blockMs,
  });
  return switched;
}

export async function runDryRunCall(
  server: RunningServer,
  mode: CallCheckMode,
  persona: PersonaId,
  repeat: number,
  scenario: Scenario = RESCHEDULE_SCENARIO,
): Promise<DryRunCall> {
  bookingStore.reset();
  pharmacyStore.reset();
  const callSid = `CA-DRY-${mode}-${persona}-${scenario.id}-${repeat}`;
  const { socket, inbox } = await connect(server.port);
  const clock = { tMs: 0 };
  const virtualEvents: VirtualEvent[] = [];
  const labeled: LabeledTurn[] = [];

  socket.send(
    JSON.stringify({
      type: "setup",
      sessionId: `VX-${callSid}`,
      callSid,
      from: "+15555550100",
      to: "+15555550101",
      direction: "inbound",
      customParameters: { mode, scenario: scenario.id },
    }),
  );
  await inbox.collectUntil((message) => message.type === "text");
  clock.tMs += 1200;
  virtualEvents.push({ tMs: clock.tMs, type: "agent_turn", text: "greeting" });
  socket.send(JSON.stringify({ type: "info", name: "agentSpeaking", value: "off" }));

  let patientActive = mode === "patient";
  for (const turn of scenario.turnsFor(persona)) {
    patientActive = await playTurn(
      turn,
      mode,
      patientActive,
      socket,
      inbox,
      clock,
      virtualEvents,
      labeled,
    );
  }

  socket.close();
  await new Promise((resolve) => setTimeout(resolve, 30));
  virtualEvents.push({ tMs: clock.tMs + 10, type: "hangup" });

  const agentEvents = server.telemetry.readJsonl(callSid) as AgentTraceEvent[];
  const scored = scoreCall({
    callSid,
    stack: mode as StackId,
    persona,
    scenario: scenario.id,
    turns: labeled,
    virtualEvents,
    agentEvents,
    expectedSlots: scenario.expectedSlots,
  });
  return { scored, callSid };
}

export async function runDryRunSuite(options: DryRunOptions = {}): Promise<ScoredCall[]> {
  const modes = options.modes ?? [...CALLCHECK_MODES];
  const personas = options.personas ?? [...PERSONA_IDS];
  const scenarios = options.scenarios ?? [...SCENARIOS];
  const repeats = options.repeats ?? 1;
  const logDir = options.logDir ?? fs.mkdtempSync(path.join(os.tmpdir(), "callcheck-bench-"));
  const server = await startServer({
    host: "127.0.0.1",
    port: 0,
    mockLlm: true,
    llmProvider: "mock",
    logDir,
    allowInsecureWs: true,
    benchmarkPath: path.join(logDir, "no-benchmark.json"),
  });

  const scored: ScoredCall[] = [];
  try {
    for (const scenario of scenarios) {
      for (const mode of modes) {
        for (const persona of personas) {
          for (let repeat = 1; repeat <= repeats; repeat += 1) {
            const result = await runDryRunCall(server, mode, persona, repeat, scenario);
            scored.push(result.scored);
          }
        }
      }
    }
  } finally {
    await server.close();
  }
  return scored;
}
