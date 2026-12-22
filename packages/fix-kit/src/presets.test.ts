import { describe, expect, it } from "vitest";
import { generateConversationRelayTwiml } from "./twiml.js";
import {
  DEFAULT_TURN_TAKING,
  PATIENT_TURN_TAKING,
  TURN_DETECTION_TURN_TAKING,
  parseMode,
} from "./presets.js";
import { buildPatientSwitchMessage } from "./config-message.js";

describe("mode parsing", () => {
  it("accepts the four named modes and aliases", () => {
    expect(parseMode("default")).toBe("default");
    expect(parseMode("turn-detection")).toBe("turn_detection");
    expect(parseMode("patient")).toBe("patient");
    expect(parseMode("adaptive")).toBe("adaptive");
  });
});

describe("TwiML generation", () => {
  const url = "wss://example.test/ws";

  it("emits ConversationRelay defaults for default mode", () => {
    const twiml = generateConversationRelayTwiml({ websocketUrl: url, mode: "default" });
    expect(twiml).toContain("<ConversationRelay");
    expect(twiml).toContain('url="wss://example.test/ws"');
    expect(twiml).toContain('turnDetection="false"');
    expect(twiml).toContain('interruptSensitivity="high"');
    expect(twiml).toContain('ignoreBackchannel="false"');
    expect(twiml).toContain('<Parameter name="mode" value="default" />');
    expect(twiml).not.toContain("turnMinSilence");
  });

  it("enables Turn Detection with Twilio default tuning", () => {
    const twiml = generateConversationRelayTwiml({ websocketUrl: url, mode: "turn_detection" });
    expect(twiml).toContain('turnDetection="true"');
    expect(twiml).toContain(`turnMinSilence="${TURN_DETECTION_TURN_TAKING.turnMinSilence}"`);
    expect(twiml).toContain(`eotThreshold="${TURN_DETECTION_TURN_TAKING.eotThreshold}"`);
    expect(twiml).toContain(`speechTimeout="${TURN_DETECTION_TURN_TAKING.speechTimeout}"`);
  });

  it("applies the Patient accessibility preset", () => {
    const twiml = generateConversationRelayTwiml({ websocketUrl: url, mode: "patient" });
    expect(twiml).toContain('turnDetection="true"');
    expect(twiml).toContain(`turnMinSilence="${PATIENT_TURN_TAKING.turnMinSilence}"`);
    expect(twiml).toContain(`speechTimeout="${PATIENT_TURN_TAKING.speechTimeout}"`);
    expect(twiml).toContain('interruptSensitivity="low"');
    expect(twiml).toContain('ignoreBackchannel="true"');
  });

  it("starts Adaptive at Default settings and always enables telemetry hooks", () => {
    const twiml = generateConversationRelayTwiml({ websocketUrl: url, mode: "adaptive" });
    expect(twiml).toContain('turnDetection="false"');
    expect(twiml).toContain(`interruptSensitivity="${DEFAULT_TURN_TAKING.interruptSensitivity}"`);
    expect(twiml).toContain('partialPrompts="true"');
    expect(twiml).toContain('includeInPrompt="turn-state"');
    expect(twiml).toContain('dtmfDetection="true"');
    expect(twiml).toContain("speaker-events");
    expect(twiml).toContain('<Parameter name="mode" value="adaptive" />');
  });
});

describe("patient switch config", () => {
  it("updates every Adaptive headline setting", () => {
    const message = buildPatientSwitchMessage();
    expect(message.type).toBe("config");
    expect(message.session.turnDetection).toBe(true);
    expect(message.session.turnMinSilence).toBe(PATIENT_TURN_TAKING.turnMinSilence);
    expect(message.session.eotThreshold).toBe(PATIENT_TURN_TAKING.eotThreshold);
    expect(message.session.speechTimeout).toBe(PATIENT_TURN_TAKING.speechTimeout);
    expect(message.session.interruptSensitivity).toBe("low");
    expect(message.session.ignoreBackchannel).toBe(true);
  });
});
