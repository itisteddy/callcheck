/** Named ConversationRelay turn-taking modes supported by CallCheck. */
export type CallCheckMode = "default" | "turn_detection" | "patient" | "adaptive";

export const CALLCHECK_MODES: readonly CallCheckMode[] = [
  "default",
  "turn_detection",
  "patient",
  "adaptive",
] as const;

export type Interruptible = "none" | "dtmf" | "speech" | "any";
export type InterruptSensitivity = "high" | "medium" | "low";
export type SpeechTimeout = "auto" | number;

/**
 * ConversationRelay attributes that control turn-taking and interruptions.
 * Values match Twilio TwiML / config-message names.
 */
export interface TurnTakingSettings {
  turnDetection: boolean;
  turnMinSilence?: number;
  eotThreshold?: number;
  speechTimeout?: SpeechTimeout;
  interruptible: Interruptible;
  interruptSensitivity: InterruptSensitivity;
  ignoreBackchannel: boolean;
}

/** Operational attributes CallCheck always enables so the agent can score calls. */
export interface OperationalSettings {
  dtmfDetection: true;
  partialPrompts: true;
  includeInPrompt: "turn-state";
  events: "speaker-events tokens-played config-updated";
  reportInputDuringAgentSpeech: "none";
}

export interface ModePreset {
  mode: CallCheckMode;
  label: string;
  summary: string;
  /** Settings applied at session start. Adaptive starts at default. */
  start: TurnTakingSettings;
  /** Settings Adaptive switches to after disfluent speech is detected. */
  patientTarget?: TurnTakingSettings;
}

export type DisfluencyKind =
  | "repetition"
  | "prolongation"
  | "block"
  | "filler"
  | "split_turn"
  | "incomplete_turn"
  | "slow_speech";

export interface DisfluencySignal {
  kind: DisfluencyKind;
  evidence: string;
  weight: number;
}

export interface DetectorObservation {
  timestampMs: number;
  text: string;
  last: boolean;
  turnState?: "start" | "interim" | "end";
  event: "prompt" | "interrupt" | "speaker";
}

export interface DetectorSnapshot {
  detected: boolean;
  score: number;
  signals: DisfluencySignal[];
  switched: boolean;
}

export interface ConversationRelayConfigMessage {
  type: "config";
  session: Record<string, string | number | boolean>;
}
