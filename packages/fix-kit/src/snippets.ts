import { generateConversationRelayTwiml } from "./twiml.js";
import type { CallCheckMode } from "./types.js";
import { CALLCHECK_MODES } from "./types.js";

export interface SnippetOptions {
  websocketUrl?: string;
  actionUrl?: string;
}

const DEFAULT_WS = "wss://YOUR_HOST/ws";
const DEFAULT_ACTION = "https://YOUR_HOST/connect-action";

/** Drop-in ConversationRelay TwiML for each CallCheck mode. */
export function twimlSnippet(mode: CallCheckMode, options: SnippetOptions = {}): string {
  return generateConversationRelayTwiml({
    websocketUrl: options.websocketUrl ?? DEFAULT_WS,
    actionUrl: options.actionUrl ?? DEFAULT_ACTION,
    mode,
  });
}

export function allTwimlSnippets(options: SnippetOptions = {}): Record<CallCheckMode, string> {
  return Object.fromEntries(
    CALLCHECK_MODES.map((mode) => [mode, twimlSnippet(mode, options)]),
  ) as Record<CallCheckMode, string>;
}

export const NODE_CONFIG_HELPER = `export function buildConfigMessage(settings) {
  const session = {};
  for (const [key, value] of Object.entries(settings)) {
    if (value !== undefined) session[key] = value;
  }
  return { type: "config", session };
}

export function buildPatientSwitchMessage() {
  return buildConfigMessage({
    turnDetection: true,
    turnMinSilence: 1200,
    eotThreshold: 0.85,
    speechTimeout: 5000,
    interruptible: "any",
    interruptSensitivity: "low",
    ignoreBackchannel: true,
    partialPrompts: true,
    includeInPrompt: "turn-state",
  });
}

// socket.send(JSON.stringify(buildPatientSwitchMessage()));
`;

export const PYTHON_CONFIG_HELPER = `def build_config_message(settings: dict) -> dict:
    session = {key: value for key, value in settings.items() if value is not None}
    return {"type": "config", "session": session}


def build_patient_switch_message() -> dict:
    return build_config_message(
        {
            "turnDetection": True,
            "turnMinSilence": 1200,
            "eotThreshold": 0.85,
            "speechTimeout": 5000,
            "interruptible": "any",
            "interruptSensitivity": "low",
            "ignoreBackchannel": True,
            "partialPrompts": True,
            "includeInPrompt": "turn-state",
        }
    )


# await websocket.send(json.dumps(build_patient_switch_message()))
`;
