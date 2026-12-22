export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LlmTurnInput {
  messages: ChatMessage[];
  utterance: string;
  dtmfDigits?: string;
}

export interface LlmTurnOutput {
  say: string;
  hangup: boolean;
  toolCalls: Array<{ name: string; args: Record<string, string>; result: unknown }>;
}

export interface LlmAdapter {
  readonly name: string;
  complete(input: LlmTurnInput): Promise<LlmTurnOutput>;
  reset?(): void;
}
