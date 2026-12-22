import type {
  CallCheckMode,
  ModePreset,
  OperationalSettings,
  TurnTakingSettings,
} from "./types.js";
import { CALLCHECK_MODES } from "./types.js";

/**
 * Twilio ConversationRelay defaults for turn-taking.
 * `turnDetection` is off; interruption is `any` / `high`; backchannels interrupt.
 */
export const DEFAULT_TURN_TAKING: TurnTakingSettings = {
  turnDetection: false,
  interruptible: "any",
  interruptSensitivity: "high",
  ignoreBackchannel: false,
};

/**
 * ConversationRelay Turn Detection with Twilio's published default tuning:
 * turnMinSilence 300 ms, eotThreshold 0.8, speechTimeout 2000 ms.
 */
export const TURN_DETECTION_TURN_TAKING: TurnTakingSettings = {
  turnDetection: true,
  turnMinSilence: 300,
  eotThreshold: 0.8,
  speechTimeout: 2000,
  interruptible: "any",
  interruptSensitivity: "high",
  ignoreBackchannel: false,
};

/**
 * CallCheck Patient accessibility preset.
 *
 * Starting values for callers who stutter, speak slowly, or pause mid-sentence.
 * Phase 3 will replace these with sweep-measured numbers. Constraints from Twilio:
 * turnMinSilence 100–2000, eotThreshold 0.5–0.9, speechTimeout 600–5000,
 * and speechTimeout at least 300 ms above turnMinSilence.
 */
export const PATIENT_TURN_TAKING: TurnTakingSettings = {
  turnDetection: true,
  turnMinSilence: 1200,
  eotThreshold: 0.85,
  speechTimeout: 5000,
  interruptible: "any",
  interruptSensitivity: "low",
  ignoreBackchannel: true,
};

/** CallCheck always turns these on so telemetry and keypad fallback work. */
export const OPERATIONAL_SETTINGS: OperationalSettings = {
  dtmfDetection: true,
  partialPrompts: true,
  includeInPrompt: "turn-state",
  events: "speaker-events tokens-played config-updated",
  reportInputDuringAgentSpeech: "none",
};

export const MODE_PRESETS: Record<CallCheckMode, ModePreset> = {
  default: {
    mode: "default",
    label: "Default",
    summary:
      "Standard ConversationRelay turn-taking: silence-based end of turn, high interrupt sensitivity.",
    start: DEFAULT_TURN_TAKING,
  },
  turn_detection: {
    mode: "turn_detection",
    label: "Turn Detection",
    summary:
      "Twilio semantics-aware Turn Detection with published default tuning.",
    start: TURN_DETECTION_TURN_TAKING,
  },
  patient: {
    mode: "patient",
    label: "Patient",
    summary:
      "CallCheck accessibility preset: longer silence, higher end-of-turn confidence, quieter interruptions.",
    start: PATIENT_TURN_TAKING,
  },
  adaptive: {
    mode: "adaptive",
    label: "Adaptive",
    summary:
      "Starts at Default for fluent callers, then switches mid-call to Patient after disfluent speech is detected.",
    start: DEFAULT_TURN_TAKING,
    patientTarget: PATIENT_TURN_TAKING,
  },
};

export function isCallCheckMode(value: string | undefined | null): value is CallCheckMode {
  return !!value && (CALLCHECK_MODES as readonly string[]).includes(value);
}

export function parseMode(
  value: string | undefined | null,
  fallback: CallCheckMode = "adaptive",
): CallCheckMode {
  if (!value) return fallback;
  const normalized = value.trim().toLowerCase().replace(/[-\s]/g, "_");
  if (normalized === "turndetection") return "turn_detection";
  if (isCallCheckMode(normalized)) return normalized;
  return fallback;
}

export function getPreset(mode: CallCheckMode): ModePreset {
  return MODE_PRESETS[mode];
}

export function startSettingsFor(mode: CallCheckMode): TurnTakingSettings {
  return { ...MODE_PRESETS[mode].start };
}

export function patientSettings(): TurnTakingSettings {
  return { ...PATIENT_TURN_TAKING };
}

/** Flatten turn-taking + operational settings into TwiML / config attribute maps. */
export function settingsToAttributes(
  turnTaking: TurnTakingSettings,
  operational: OperationalSettings = OPERATIONAL_SETTINGS,
): Record<string, string> {
  const attrs: Record<string, string> = {
    interruptible: turnTaking.interruptible,
    interruptSensitivity: turnTaking.interruptSensitivity,
    ignoreBackchannel: String(turnTaking.ignoreBackchannel),
    dtmfDetection: String(operational.dtmfDetection),
    partialPrompts: String(operational.partialPrompts),
    includeInPrompt: operational.includeInPrompt,
    events: operational.events,
    reportInputDuringAgentSpeech: operational.reportInputDuringAgentSpeech,
  };

  if (turnTaking.turnDetection) {
    attrs.turnDetection = "true";
    if (turnTaking.turnMinSilence !== undefined) {
      attrs.turnMinSilence = String(turnTaking.turnMinSilence);
    }
    if (turnTaking.eotThreshold !== undefined) {
      attrs.eotThreshold = String(turnTaking.eotThreshold);
    }
    if (turnTaking.speechTimeout !== undefined) {
      attrs.speechTimeout = String(turnTaking.speechTimeout);
    }
  } else {
    attrs.turnDetection = "false";
    if (turnTaking.speechTimeout !== undefined) {
      attrs.speechTimeout = String(turnTaking.speechTimeout);
    }
  }

  return attrs;
}
