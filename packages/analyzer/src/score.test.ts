import { describe, expect, it } from "vitest";
import { buildReport, scoreCall } from "./score.js";
import { wilsonInterval } from "./stats.js";
import type { ScoredCallInput } from "./types.js";

function baseCall(overrides: Partial<ScoredCallInput> = {}): ScoredCallInput {
  return {
    callSid: "CA-TEST",
    stack: "default",
    persona: "block-3s",
    scenario: "appointment-reschedule",
    expectedSlots: { reference: "REF-1042", day: "Friday", time: "2:00 PM" },
    turns: [
      {
        id: "slot",
        intendedText: "Friday at 2 PM",
        startMs: 1000,
        eouMs: 5000,
        blockMs: 3000,
      },
    ],
    virtualEvents: [
      { tMs: 2200, type: "prompt", turnId: "slot", text: "Friday at", last: true },
      { tMs: 2300, type: "agent_turn", text: "What day and time would you like instead?" },
      { tMs: 5000, type: "caller_eou", turnId: "slot" },
      { tMs: 5100, type: "prompt", turnId: "slot", text: "2 PM", last: true },
    ],
    agentEvents: [
      {
        tsMs: 6000,
        type: "tool_call",
        name: "reschedule_appointment",
        result: { reference: "REF-1042", day: "Friday", time: "2:00 PM" },
      },
    ],
    ...overrides,
  };
}

describe("analyzer", () => {
  it("flags a split turn and premature barge-in when the agent speaks during a block", () => {
    const scored = scoreCall(baseCall());
    expect(scored.metrics.prematureBargeIn).toBe(true);
    expect(scored.metrics.turnSplit).toBe(true);
    expect(scored.metrics.turnCompletion).toBe(false);
    expect(scored.metrics.blockSurvived).toBe(false);
    expect(scored.metrics.taskSuccess).toBe(true);
    expect(scored.metrics.slotAccuracy).toBe(1);
  });

  it("scores a patient turn that waits through the block", () => {
    const scored = scoreCall(
      baseCall({
        stack: "patient",
        virtualEvents: [
          { tMs: 6200, type: "prompt", turnId: "slot", text: "Friday at 2 PM", last: true },
          { tMs: 6300, type: "agent_turn", text: "I can move your appointment to Friday at 2:00 PM." },
        ],
      }),
    );
    expect(scored.metrics.prematureBargeIn).toBe(false);
    expect(scored.metrics.turnSplit).toBe(false);
    expect(scored.metrics.turnCompletion).toBe(true);
    expect(scored.metrics.blockSurvived).toBe(true);
    expect(scored.metrics.responseLatencyMs).toBe(1300);
  });

  it("detects an early hang-up during a labeled block", () => {
    const scored = scoreCall(
      baseCall({
        virtualEvents: [
          { tMs: 2500, type: "hangup" },
          { tMs: 5000, type: "caller_eou", turnId: "slot" },
        ],
      }),
    );
    expect(scored.metrics.earlyHangup).toBe(true);
  });

  it("builds a simulated report with Wilson intervals and a patience curve", () => {
    const failed = scoreCall(baseCall({ callSid: "CA-1", stack: "default" }));
    const passed = scoreCall(
      baseCall({
        callSid: "CA-2",
        stack: "patient",
        virtualEvents: [
          { tMs: 6200, type: "prompt", turnId: "slot", text: "Friday at 2 PM", last: true },
          { tMs: 6300, type: "agent_turn", text: "confirm" },
        ],
      }),
    );
    const report = buildReport([failed, passed], {
      mode: "simulated",
      generatedAt: "2026-12-22T00:00:00.000Z",
    });
    expect(report.mode).toBe("simulated");
    expect(report.rows).toHaveLength(2);
    expect(report.patienceCurve.some((point) => point.stack === "patient" && point.seconds === 3)).toBe(
      true,
    );
    const patient = report.patienceCurve.find(
      (point) => point.stack === "patient" && point.seconds === 3,
    );
    expect(patient?.survivalRate).toBe(1);
  });

  it("computes a Wilson 95% interval", () => {
    const interval = wilsonInterval(5, 5);
    expect(interval).not.toBeNull();
    expect(interval!.low).toBeGreaterThan(0.4);
    expect(interval!.high).toBe(1);
  });
});
