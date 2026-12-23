import {
  createPharmacyState,
  handlePharmacyTurn,
  type PharmacyState,
} from "../conversation/pharmacy-machine.js";
import {
  createConversationState,
  handleConversationTurn,
  type ConversationState,
} from "../conversation/state-machine.js";
import type { LlmAdapter, LlmTurnInput, LlmTurnOutput } from "./types.js";

export type CallScenario = "appointment-reschedule" | "pharmacy-refill";

export function parseScenario(value: string | undefined | null): CallScenario {
  const normalized = (value ?? "").trim().toLowerCase().replace(/[_\s]/g, "-");
  if (normalized === "pharmacy" || normalized === "pharmacy-refill" || normalized === "refill") {
    return "pharmacy-refill";
  }
  return "appointment-reschedule";
}

/**
 * Deterministic local model used when MOCK_LLM=1.
 * It drives the rescheduling or pharmacy state machine so WebSocket tests need no API keys.
 */
export class MockLlmAdapter implements LlmAdapter {
  readonly name = "mock";
  private reschedule: ConversationState = createConversationState();
  private pharmacy: PharmacyState = createPharmacyState();

  constructor(private scenario: CallScenario = "appointment-reschedule") {}

  setScenario(scenario: CallScenario): void {
    this.scenario = scenario;
    this.reset();
  }

  reset(): void {
    this.reschedule = createConversationState();
    this.pharmacy = createPharmacyState();
  }

  async complete(input: LlmTurnInput): Promise<LlmTurnOutput> {
    if (this.scenario === "pharmacy-refill") {
      const result = handlePharmacyTurn(this.pharmacy, input.utterance, input.dtmfDigits);
      this.pharmacy = result.state;
      return {
        say: result.say,
        hangup: result.hangup,
        toolCalls: result.toolCalls,
      };
    }
    const result = handleConversationTurn(this.reschedule, input.utterance, input.dtmfDigits);
    this.reschedule = result.state;
    return {
      say: result.say,
      hangup: result.hangup,
      toolCalls: result.toolCalls,
    };
  }
}
