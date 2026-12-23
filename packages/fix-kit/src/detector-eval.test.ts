import { describe, expect, it } from "vitest";
import { evaluateDetector, HELD_OUT_DETECTOR_CASES } from "./detector-eval.js";

describe("held-out detector metrics", () => {
  it("scores fluent controls against disfluent personas", () => {
    const metrics = evaluateDetector();
    expect(metrics.n).toBe(HELD_OUT_DETECTOR_CASES.length);
    expect(metrics.precision).toBeGreaterThanOrEqual(0.8);
    expect(metrics.recall).toBeGreaterThanOrEqual(0.7);
    expect(metrics.byPersona.fluent?.n).toBeGreaterThan(0);
    expect(metrics.byPersona.repetitions?.recall).toBe(1);
    expect(metrics.byPersona.prolongations?.recall).toBe(1);
    expect(metrics.falsePositive).toBe(0);
  });
});
