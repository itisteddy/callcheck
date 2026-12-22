import type { ConversationRelayConfigMessage, TurnTakingSettings } from "./types.js";
import { PATIENT_TURN_TAKING } from "./presets.js";

/**
 * Build a ConversationRelay `config` WebSocket message.
 * Only named fields are sent; Twilio leaves every omitted setting unchanged.
 */
export function buildConfigMessage(
  settings: Record<string, string | number | boolean | undefined>,
): ConversationRelayConfigMessage {
  const session: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(settings)) {
    if (value !== undefined) {
      session[key] = value;
    }
  }
  return { type: "config", session };
}

/** Mid-call switch from Default / Adaptive start into the Patient preset. */
export function buildPatientSwitchMessage(
  settings: TurnTakingSettings = PATIENT_TURN_TAKING,
): ConversationRelayConfigMessage {
  return buildConfigMessage({
    turnDetection: settings.turnDetection,
    turnMinSilence: settings.turnMinSilence,
    eotThreshold: settings.eotThreshold,
    speechTimeout: settings.speechTimeout,
    interruptible: settings.interruptible,
    interruptSensitivity: settings.interruptSensitivity,
    ignoreBackchannel: settings.ignoreBackchannel,
    partialPrompts: true,
    includeInPrompt: "turn-state",
  });
}

export function serializeConfigMessage(message: ConversationRelayConfigMessage): string {
  return JSON.stringify(message);
}
