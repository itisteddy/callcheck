import { getPreset, parseMode, settingsToAttributes } from "./presets.js";
import type { CallCheckMode } from "./types.js";

export interface TwimlOptions {
  websocketUrl: string;
  mode?: string | CallCheckMode;
  /** Value written to the TwiML `<Parameter name="mode">`. Defaults to the resolved mode. */
  parameterMode?: string;
  actionUrl?: string;
  welcomeGreeting?: string;
  hints?: string;
  language?: string;
  extraParameters?: Record<string, string>;
}

const DEFAULT_HINTS =
  "CallCheck,appointment,reschedule,reference,Thursday,Friday,Monday,Tuesday,Wednesday,Patient,Adaptive";

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function renderAttributes(attrs: Record<string, string>): string {
  return Object.entries(attrs)
    .map(([key, value]) => `${key}="${escapeXml(value)}"`)
    .join(" ");
}

/**
 * Generate `<Response><Connect><ConversationRelay>` TwiML for a CallCheck mode.
 * Mode is also passed as a `<Parameter>` so the WebSocket `setup` message can read it.
 */
export function generateConversationRelayTwiml(options: TwimlOptions): string {
  const mode = parseMode(options.mode, "adaptive");
  const parameterMode = options.parameterMode ?? mode;
  const preset = getPreset(mode);
  const attrs = settingsToAttributes(preset.start);

  const relayAttrs: Record<string, string> = {
    url: options.websocketUrl,
    language: options.language ?? "en-US",
    hints: options.hints ?? DEFAULT_HINTS,
    ...attrs,
  };

  if (options.welcomeGreeting) {
    relayAttrs.welcomeGreeting = options.welcomeGreeting;
  }

  const connectOpen = options.actionUrl
    ? `<Connect action="${escapeXml(options.actionUrl)}">`
    : "<Connect>";

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<Response>",
    `  ${connectOpen}`,
    `    <ConversationRelay ${renderAttributes(relayAttrs)}>`,
    `      <Parameter name="mode" value="${escapeXml(parameterMode)}" />`,
    ...Object.entries(options.extraParameters ?? {}).map(
      ([name, value]) =>
        `      <Parameter name="${escapeXml(name)}" value="${escapeXml(value)}" />`,
    ),
    "    </ConversationRelay>",
    "  </Connect>",
    "</Response>",
    "",
  ].join("\n");
}
