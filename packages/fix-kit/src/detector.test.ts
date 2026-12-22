import { describe, expect, it } from "vitest";
import { DisfluencyDetector, analyzeTranscript } from "./detector.js";

describe("DisfluencyDetector", () => {
  it("flags whole-word repetitions", () => {
    const snapshot = analyzeTranscript("I I I need to reschedule");
    expect(snapshot.detected).toBe(true);
    expect(snapshot.signals.some((signal) => signal.kind === "repetition")).toBe(true);
  });

  it("flags hyphenated syllable repetitions", () => {
    const snapshot = analyzeTranscript("th-th-thursday please");
    expect(snapshot.detected).toBe(true);
    expect(snapshot.signals.some((signal) => signal.kind === "repetition")).toBe(true);
  });

  it("flags prolongations", () => {
    const snapshot = analyzeTranscript("I need to reschedule my annnual checkup");
    expect(snapshot.detected).toBe(true);
    expect(snapshot.signals.some((signal) => signal.kind === "prolongation")).toBe(true);
  });

  it("does not flag fluent speech", () => {
    const snapshot = analyzeTranscript("I need to reschedule my Thursday appointment");
    expect(snapshot.detected).toBe(false);
  });

  it("detects a split turn across two final prompts", () => {
    const detector = new DisfluencyDetector();
    detector.observe({
      timestampMs: 1000,
      text: "I would like to",
      last: true,
      event: "prompt",
    });
    const snapshot = detector.observe({
      timestampMs: 1800,
      text: "reschedule my appointment",
      last: true,
      event: "prompt",
    });
    expect(snapshot.signals.some((signal) => signal.kind === "split_turn")).toBe(true);
    expect(snapshot.detected).toBe(true);
  });
});
