import {
  createConversationState,
  handleConversationTurn,
  type ConversationState,
} from "../conversation/state-machine.js";
import type { LlmAdapter, LlmTurnInput, LlmTurnOutput } from "./types.js";

/**
 * Deterministic local model used when MOCK_LLM=1.
 * It drives the rescheduling state machine so WebSocket tests need no API keys.
 */
export class MockLlmAdapter implements LlmAdapter {
  readonly name = "mock";
  private state: ConversationState = createConversationState();

  reset(): void {
    this.state = createConversationState();
  }

  async complete(input: LlmTurnInput): Promise<LlmTurnOutput> {
    const result = handleConversationTurn(this.state, input.utterance, input.dtmfDigits);
    this.state = result.state;
    return {
      say: result.say,
      hangup: result.hangup,
      toolCalls: result.toolCalls,
    };
  }
}
