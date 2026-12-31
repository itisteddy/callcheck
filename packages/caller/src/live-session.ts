import type { WebSocket } from "ws";
import { decodeMediaPayload } from "./mulaw.js";
import { clearMessage, parseStreamEvent, playFrames, playSilence } from "./media-stream.js";
import {
  renderTurnFrames,
  scenarioById,
  type CallerTurn,
  type PersonaId,
  type Scenario,
} from "./personas.js";
import { TurnVad } from "./vad.js";

export type LiveSessionStatus =
  | "completed"
  | "missing_audio"
  | "timeout"
  | "failed"
  | "cancelled";

export interface LiveTurnRecord {
  id: string;
  intendedText: string;
  startMs: number;
  eouMs: number;
  blockMs?: number;
  reprompted: boolean;
}

export interface LiveSessionResult {
  callSid: string;
  streamSid: string;
  persona: PersonaId;
  scenario: string;
  status: LiveSessionStatus;
  error?: string;
  turns: LiveTurnRecord[];
  inboundSpeechFrames: number;
  outboundSpeechFrames: number;
  agentUtterances: number;
  durationMs: number;
  missingTraceHint?: boolean;
}

export interface LiveSessionOptions {
  persona: PersonaId;
  scenario?: Scenario | string;
  maxCallMs?: number;
  agentEndSilenceMs?: number;
  greetingTimeoutMs?: number;
  replyTimeoutMs?: number;
  maxRepromptsPerTurn?: number;
  /** Agent utterances shorter than this are treated as corrections/reprompts. */
  shortReplyMs?: number;
  realtime?: boolean;
  forceFallbackSpeech?: boolean;
  now?: () => number;
}

function resolveScenario(scenario: LiveSessionOptions["scenario"]): Scenario {
  if (!scenario) return scenarioById("appointment-reschedule");
  if (typeof scenario === "string") return scenarioById(scenario);
  return scenario;
}

/**
 * Drive one bidirectional Media Stream: wait for agent speech, speak a turn,
 * re-speak on short correction/reprompt replies, preserve stuttering and blocks.
 */
export function attachLiveSession(
  socket: WebSocket,
  options: LiveSessionOptions,
): Promise<LiveSessionResult> {
  const scenario = resolveScenario(options.scenario);
  const persona = options.persona;
  const turns = scenario.turnsFor(persona);
  const maxCallMs = options.maxCallMs ?? 120_000;
  const greetingTimeoutMs = options.greetingTimeoutMs ?? 20_000;
  const replyTimeoutMs = options.replyTimeoutMs ?? 25_000;
  const maxReprompts = options.maxRepromptsPerTurn ?? 2;
  const shortReplyMs = options.shortReplyMs ?? 1600;
  const realtime = options.realtime ?? true;
  const now = options.now ?? Date.now;

  return new Promise((resolve) => {
    let settled = false;
    const startedAt = now();
    let callSid = "";
    let streamSid = "";
    let inboundSpeechFrames = 0;
    let outboundSpeechFrames = 0;
    let agentUtterances = 0;
    const turnRecords: LiveTurnRecord[] = [];
    let vad = new TurnVad({ endSilenceMs: options.agentEndSilenceMs ?? 700 });
    let agentSpeechMs = 0;
    let waitingForAgent = true;
    let agentWaitDeadline = startedAt + greetingTimeoutMs;
    let nextTurnIndex = 0;
    let reprompts = 0;
    let playing = false;
    let lastPlayed: CallerTurn | undefined;
    let sawGreeting = false;

    const finish = (status: LiveSessionStatus, error?: string) => {
      if (settled) return;
      settled = true;
      clearInterval(watchdog);
      try {
        if (streamSid) socket.send(clearMessage(streamSid));
      } catch {
        // ignore
      }
      try {
        socket.close();
      } catch {
        // ignore
      }
      resolve({
        callSid,
        streamSid,
        persona,
        scenario: scenario.id,
        status,
        error,
        turns: turnRecords,
        inboundSpeechFrames,
        outboundSpeechFrames,
        agentUtterances,
        durationMs: now() - startedAt,
        missingTraceHint: inboundSpeechFrames === 0,
      });
    };

    const watchdog = setInterval(() => {
      if (settled) return;
      if (now() - startedAt >= maxCallMs) {
        finish("timeout", `Call exceeded max duration ${maxCallMs}ms`);
        return;
      }
      if (waitingForAgent && !playing && now() > agentWaitDeadline) {
        if (!sawGreeting && inboundSpeechFrames === 0) {
          finish("missing_audio", "No inbound agent audio before timeout");
        } else if (nextTurnIndex >= turns.length) {
          finish("completed");
        } else {
          finish("timeout", "Timed out waiting for agent reply");
        }
      }
    }, 200);

    const recordTurn = (turn: CallerTurn, startMs: number, eouMs: number, reprompted: boolean) => {
      const existing = turnRecords.find((row) => row.id === turn.id);
      if (existing) {
        existing.eouMs = eouMs;
        existing.reprompted = existing.reprompted || reprompted;
        return;
      }
      turnRecords.push({
        id: turn.id,
        intendedText: turn.intendedText,
        startMs,
        eouMs,
        blockMs: turn.blockMs,
        reprompted,
      });
    };

    const playTurn = async (turn: CallerTurn, asReprompt: boolean) => {
      if (settled || !streamSid) return;
      playing = true;
      waitingForAgent = false;
      const turnStart = now() - startedAt;
      const frames = renderTurnFrames(turn, { forceFallback: options.forceFallbackSpeech });
      outboundSpeechFrames += frames.filter((frame) => frame.some((b) => b !== 0xff)).length;
      await playFrames(socket, streamSid, frames, {
        realtime,
        markName: asReprompt ? `${turn.id}-reprompt` : turn.id,
      });
      await playSilence(socket, streamSid, 400, realtime);
      recordTurn(turn, turnStart, now() - startedAt, asReprompt);
      lastPlayed = turn;
      vad = new TurnVad({ endSilenceMs: options.agentEndSilenceMs ?? 700 });
      agentSpeechMs = 0;
      waitingForAgent = true;
      agentWaitDeadline = now() + replyTimeoutMs;
      playing = false;
    };

    const onAgentUtteranceEnded = () => {
      agentUtterances += 1;
      const utteranceMs = agentSpeechMs;
      agentSpeechMs = 0;
      if (playing) return;

      if (!sawGreeting) {
        sawGreeting = true;
        const first = turns[0];
        if (!first) {
          finish("completed");
          return;
        }
        nextTurnIndex = 1;
        reprompts = 0;
        void playTurn(first, false);
        return;
      }

      if (nextTurnIndex >= turns.length) {
        finish("completed");
        return;
      }

      // Short agent reply after we spoke → likely a correction/reprompt.
      if (lastPlayed && utteranceMs > 0 && utteranceMs < shortReplyMs && reprompts < maxReprompts) {
        reprompts += 1;
        void playTurn(lastPlayed, true);
        return;
      }

      const next = turns[nextTurnIndex];
      if (!next) {
        finish("completed");
        return;
      }
      nextTurnIndex += 1;
      reprompts = 0;
      void playTurn(next, false);
    };

    socket.on("message", (data) => {
      if (settled) return;
      let event: { event: string; [key: string]: unknown };
      try {
        event = parseStreamEvent(String(data));
      } catch {
        return;
      }

      if (event.event === "connected") return;

      if (event.event === "start") {
        const start = event.start as
          | { streamSid?: string; callSid?: string; customParameters?: Record<string, string> }
          | undefined;
        streamSid = String(event.streamSid ?? start?.streamSid ?? "");
        callSid = String(start?.callSid ?? event.callSid ?? "");
        vad.reset();
        agentSpeechMs = 0;
        waitingForAgent = true;
        agentWaitDeadline = now() + greetingTimeoutMs;
        return;
      }

      if (event.event === "media") {
        const media = event.media as { payload?: string; track?: string } | undefined;
        if (!media?.payload) return;
        if (media.track === "outbound") return;
        const frame = decodeMediaPayload(media.payload);
        if (frame.some((byte) => byte !== 0xff)) inboundSpeechFrames += 1;
        if (!waitingForAgent || playing) return;
        const before = vad.heardSpeech;
        const result = vad.push(frame);
        if (result.speaking) agentSpeechMs += 20;
        // If VAD just started hearing speech, keep counting.
        if (!before && result.speaking) agentSpeechMs = 20;
        if (result.ended) onAgentUtteranceEnded();
        return;
      }

      if (event.event === "stop") {
        if (nextTurnIndex >= turns.length && turnRecords.length > 0) finish("completed");
        else finish("cancelled", "Media stream stopped early");
      }
    });

    socket.on("close", () => {
      if (!settled) {
        if (nextTurnIndex >= turns.length && turnRecords.length > 0) finish("completed");
        else finish("cancelled", "Socket closed before scenario finished");
      }
    });

    socket.on("error", (error) => {
      finish("failed", error instanceof Error ? error.message : String(error));
    });
  });
}
