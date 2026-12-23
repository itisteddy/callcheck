import {
  DisfluencyDetector,
  PHARMACY_SPOKEN,
  SPOKEN,
  TurnAggregator,
  buildPatientSwitchMessage,
  getPreset,
  parseMode,
  type CallCheckMode,
} from "@callcheck/fix-kit";
import type { WebSocket } from "ws";
import type { AgentConfig } from "./config.js";
import { createLlmAdapter } from "./llm/adapter.js";
import { parseScenario, type CallScenario } from "./llm/mock.js";
import type { LlmAdapter } from "./llm/types.js";
import {
  endSession,
  parseInbound,
  textToken,
  type DtmfMessage,
  type InterruptMessage,
  type PromptMessage,
  type SetupMessage,
} from "./protocol.js";
import type { TelemetryLogger } from "./telemetry/logger.js";

const MODE_BY_DIGIT: Record<string, CallCheckMode> = {
  "1": "default",
  "2": "turn_detection",
  "3": "patient",
  "4": "adaptive",
};

export interface SessionDeps {
  config: AgentConfig;
  telemetry: TelemetryLogger;
  now?: () => number;
}

export class ConversationSession {
  private callSid = "unknown";
  private sessionId: string | undefined;
  private mode: CallCheckMode;
  private scenario: CallScenario;
  private llm: LlmAdapter;
  private detector = new DisfluencyDetector();
  private aggregator: TurnAggregator;
  private history: Array<{ role: "user" | "assistant"; content: string }> = [];
  private speaking = false;
  private closed = false;
  private choosingMode = false;
  private pendingDtmf = "";
  private inSlotCapture = false;
  private holdTimer: NodeJS.Timeout | undefined;
  private holdGeneration = 0;
  private readonly now: () => number;

  constructor(
    private readonly socket: WebSocket,
    private readonly deps: SessionDeps,
  ) {
    this.mode = deps.config.mode;
    this.scenario = deps.config.scenario;
    this.llm = createLlmAdapter(deps.config, this.mode, this.scenario);
    this.aggregator = new TurnAggregator(deps.config.turnHoldMs);
    this.now = deps.now ?? Date.now;
  }

  async handleRaw(raw: string): Promise<void> {
    const message = parseInbound(raw);
    switch (message.type) {
      case "setup":
        await this.onSetup(message as SetupMessage);
        break;
      case "prompt":
        await this.onPrompt(message as PromptMessage);
        break;
      case "interrupt":
        this.onInterrupt(message as InterruptMessage);
        break;
      case "dtmf":
        await this.onDtmf(message as DtmfMessage);
        break;
      case "info":
        this.onInfo(message as { name?: string; value?: unknown });
        break;
      case "error":
        this.log("error", { description: (message as { description?: string }).description });
        break;
      default:
        this.log("info", { name: "unknown", value: message });
    }
  }

  hangup(reason = "socket_closed"): void {
    if (this.closed) return;
    this.closed = true;
    this.clearHold();
    this.log("hangup", { reason });
  }

  private async onSetup(message: SetupMessage): Promise<void> {
    this.callSid = message.callSid ?? `LOCAL-${this.now()}`;
    this.sessionId = message.sessionId;
    const requested = message.customParameters?.mode;
    this.mode = parseMode(requested, this.deps.config.mode);
    this.scenario = parseScenario(message.customParameters?.scenario ?? this.deps.config.scenario);
    this.llm = createLlmAdapter(this.deps.config, this.mode, this.scenario);
    this.llm.reset?.();
    this.aggregator.reset();
    this.choosingMode = requested === "menu" || requested === "";
    this.inSlotCapture = false;

    this.log("setup", {
      from: message.from,
      to: message.to,
      direction: message.direction,
      scenario: this.scenario,
      customParameters: message.customParameters ?? {},
    });

    const greetingBase =
      this.scenario === "pharmacy-refill" ? PHARMACY_SPOKEN.greeting : SPOKEN.greeting;
    const greeting = this.choosingMode ? `${greetingBase} ${SPOKEN.modeMenu}` : greetingBase;
    this.speak(greeting);
  }

  private async onPrompt(message: PromptMessage): Promise<void> {
    const text = message.voicePrompt ?? "";
    const last = message.last !== false;
    this.log(last ? "prompt" : "partial", {
      text,
      last,
      lang: message.lang,
      turnState: message.turnState,
    });

    if (this.mode === "adaptive") {
      this.maybeAdapt({
        text,
        last,
        turnState: message.turnState,
        event: "prompt",
      });
    }

    if (!last) return;

    const decision = this.aggregator.ingest(text);
    if (decision.action === "hold") {
      this.log("turn_hold", {
        text: decision.text,
        reason: decision.reason,
        holdMs: decision.holdMs,
      });
      this.scheduleHold(decision.holdMs);
      return;
    }

    this.clearHold();
    await this.handleFinalUtterance(decision.text);
  }

  private scheduleHold(holdMs: number): void {
    this.clearHold();
    const generation = ++this.holdGeneration;
    this.holdTimer = setTimeout(() => {
      if (generation !== this.holdGeneration || this.closed) return;
      const flushed = this.aggregator.flush();
      if (!flushed) return;
      void this.handleFinalUtterance(flushed.text);
    }, holdMs);
  }

  private clearHold(): void {
    if (this.holdTimer) {
      clearTimeout(this.holdTimer);
      this.holdTimer = undefined;
    }
    this.holdGeneration += 1;
  }

  private async handleFinalUtterance(text: string): Promise<void> {
    if (this.choosingMode) {
      const chosen = this.parseSpokenMode(text);
      if (chosen) {
        this.applyMode(chosen, "spoken");
        this.choosingMode = false;
        this.speak(this.scenario === "pharmacy-refill" ? PHARMACY_SPOKEN.greeting : SPOKEN.greeting);
        return;
      }
    }
    await this.respond(text);
  }

  private onInterrupt(message: InterruptMessage): void {
    this.speaking = false;
    this.log("interrupt", {
      utteranceUntilInterrupt: message.utteranceUntilInterrupt,
      durationUntilInterruptMs: message.durationUntilInterruptMs,
    });
    const last = this.history[this.history.length - 1];
    if (last?.role === "assistant" && message.utteranceUntilInterrupt) {
      last.content = message.utteranceUntilInterrupt;
    }
  }

  private async onDtmf(message: DtmfMessage): Promise<void> {
    const digit = message.digit ?? "";
    this.log("dtmf", { digit });
    if (!digit) return;

    if (this.choosingMode && MODE_BY_DIGIT[digit]) {
      this.applyMode(MODE_BY_DIGIT[digit]!, "dtmf");
      this.choosingMode = false;
      this.pendingDtmf = "";
      this.speak(this.scenario === "pharmacy-refill" ? PHARMACY_SPOKEN.greeting : SPOKEN.greeting);
      return;
    }

    if (digit === "#") {
      const digits = this.pendingDtmf;
      this.pendingDtmf = "";
      await this.respond("", digits || "#");
      return;
    }

    this.pendingDtmf += digit;
    const slotReady = this.inSlotCapture && this.pendingDtmf.replace(/\D/g, "").length >= 2;
    const idReady = !this.inSlotCapture && this.pendingDtmf.replace(/\D/g, "").length >= 4;
    if (slotReady || idReady) {
      const digits = this.pendingDtmf;
      this.pendingDtmf = "";
      await this.respond("", digits);
    }
  }

  private onInfo(message: { name?: string; value?: unknown }): void {
    if (message.name === "clientSpeaking" || message.name === "agentSpeaking") {
      this.log("speaker", { name: message.name, value: message.value });
      if (message.name === "agentSpeaking") {
        this.speaking = message.value === "on";
      }
      if (this.mode === "adaptive" && message.name === "clientSpeaking") {
        this.maybeAdapt({
          text: String(message.value ?? ""),
          last: message.value === "off",
          event: "speaker",
        });
      }
      return;
    }
    this.log("info", { name: message.name, value: message.value });
  }

  private maybeAdapt(observation: {
    text: string;
    last: boolean;
    turnState?: "start" | "interim" | "end";
    event: "prompt" | "speaker";
  }): void {
    const snapshot = this.detector.observe({
      timestampMs: this.now(),
      text: observation.text,
      last: observation.last,
      turnState: observation.turnState,
      event: observation.event,
    });
    if (!snapshot.detected || snapshot.switched) return;

    const configMessage = buildPatientSwitchMessage();
    this.send(configMessage);
    this.detector.markSwitched();
    this.log("config_switch", {
      from: "default",
      to: "patient",
      score: snapshot.score,
      signals: snapshot.signals,
      message: configMessage,
    });
    if (!this.speaking) {
      this.speak(SPOKEN.takeYourTime);
    }
  }

  private async respond(utterance: string, dtmfDigits?: string): Promise<void> {
    try {
      const output = await this.llm.complete({
        messages: this.history,
        utterance,
        dtmfDigits,
      });
      for (const call of output.toolCalls) {
        this.log("tool_call", call);
      }
      if (utterance) {
        this.history.push({ role: "user", content: utterance });
      }
      this.history.push({ role: "assistant", content: output.say });
      this.inSlotCapture = /day and time|pick it up|what time/i.test(output.say);
      this.speak(output.say);
      if (output.hangup) {
        this.send(endSession("booking_complete"));
      }
    } catch (error) {
      const description = error instanceof Error ? error.message : String(error);
      this.log("error", { description });
      this.speak("Sorry, something went wrong on my side. Please try again.");
    }
  }

  private speak(text: string): void {
    this.speaking = true;
    this.log("agent_turn", { text });
    this.send(textToken(text, true));
  }

  private applyMode(mode: CallCheckMode, source: string): void {
    const previous = this.mode;
    this.mode = mode;
    this.llm = createLlmAdapter(this.deps.config, mode, this.scenario);
    this.llm.reset?.();
    const preset = getPreset(mode);
    const target = preset.start;
    this.send({
      type: "config",
      session: {
        turnDetection: target.turnDetection,
        ...(target.turnMinSilence !== undefined ? { turnMinSilence: target.turnMinSilence } : {}),
        ...(target.eotThreshold !== undefined ? { eotThreshold: target.eotThreshold } : {}),
        ...(target.speechTimeout !== undefined ? { speechTimeout: target.speechTimeout } : {}),
        interruptible: target.interruptible,
        interruptSensitivity: target.interruptSensitivity,
        ignoreBackchannel: target.ignoreBackchannel,
      },
    });
    this.log("config_switch", { from: previous, to: mode, source });
  }

  private parseSpokenMode(text: string): CallCheckMode | undefined {
    const normalized = text.toLowerCase();
    if (normalized.includes("turn detection")) return "turn_detection";
    if (normalized.includes("patient")) return "patient";
    if (normalized.includes("adaptive")) return "adaptive";
    if (normalized.includes("default")) return "default";
    return undefined;
  }

  private send(payload: unknown): void {
    if (this.socket.readyState === this.socket.OPEN) {
      this.socket.send(JSON.stringify(payload));
    }
  }

  private log(
    type: Parameters<TelemetryLogger["record"]>[0]["type"],
    extra: Record<string, unknown>,
  ): void {
    this.deps.telemetry.record({
      callSid: this.callSid,
      sessionId: this.sessionId,
      type,
      mode: this.mode,
      tsMs: this.now(),
      ...extra,
    });
  }
}
