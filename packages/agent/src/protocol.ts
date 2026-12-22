export interface SetupMessage {
  type: "setup";
  sessionId?: string;
  callSid?: string;
  accountSid?: string;
  from?: string;
  to?: string;
  direction?: string;
  customParameters?: Record<string, string>;
}

export interface PromptMessage {
  type: "prompt";
  voicePrompt?: string;
  lang?: string;
  last?: boolean;
  turnState?: "start" | "interim" | "end";
}

export interface InterruptMessage {
  type: "interrupt";
  utteranceUntilInterrupt?: string;
  durationUntilInterruptMs?: number;
}

export interface DtmfMessage {
  type: "dtmf";
  digit?: string;
}

export interface InfoMessage {
  type: "info";
  name?: string;
  value?: unknown;
}

export interface ErrorMessage {
  type: "error";
  description?: string;
}

export type InboundMessage =
  | SetupMessage
  | PromptMessage
  | InterruptMessage
  | DtmfMessage
  | InfoMessage
  | ErrorMessage
  | { type: string; [key: string]: unknown };

export interface TextTokenMessage {
  type: "text";
  token: string;
  last: boolean;
  interruptible?: boolean;
}

export function parseInbound(raw: string): InboundMessage {
  const parsed = JSON.parse(raw) as InboundMessage;
  if (!parsed || typeof parsed !== "object" || typeof parsed.type !== "string") {
    throw new Error("Invalid ConversationRelay message");
  }
  return parsed;
}

export function textToken(token: string, last: boolean): TextTokenMessage {
  return { type: "text", token, last, interruptible: true };
}

export function endSession(reason: string): { type: "end"; handoffData: string } {
  return { type: "end", handoffData: JSON.stringify({ reason }) };
}
