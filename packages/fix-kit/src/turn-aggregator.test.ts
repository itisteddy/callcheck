import { describe, expect, it } from "vitest";
import {
  TurnAggregator,
  inspectTurnCompleteness,
  looksIncompleteTurn,
} from "./turn-aggregator.js";

describe("turn completeness", () => {
  it("treats complete booking turns as finished", () => {
    expect(looksIncompleteTurn("My reference is REF-1042")).toBe(false);
    expect(looksIncompleteTurn("Friday at 2 PM")).toBe(false);
    expect(looksIncompleteTurn("yes")).toBe(false);
    expect(looksIncompleteTurn("I I I need to reschedule")).toBe(false);
  });

  it("flags fillers, conjunctions, partial words, and incomplete intent", () => {
    expect(inspectTurnCompleteness("I need to").reason).toBe("incomplete_intent");
    expect(inspectTurnCompleteness("Friday at").reason).toBe("incomplete_intent");
    expect(inspectTurnCompleteness("um").reason).toBe("trailing_filler");
    expect(inspectTurnCompleteness("I want Friday and").reason).toBe("trailing_conjunction");
    expect(inspectTurnCompleteness("resched-").reason).toBe("partial_word");
    expect(inspectTurnCompleteness("I I").reason).toBe("open_disfluency");
  });
});

describe("TurnAggregator", () => {
  it("flushes a complete final immediately", () => {
    const aggregator = new TurnAggregator();
    const decision = aggregator.ingest("REF-1042");
    expect(decision.action).toBe("flush");
    expect(decision.text).toBe("REF-1042");
    expect(decision.held).toBe(false);
  });

  it("holds an incomplete final and merges the continuation", () => {
    const aggregator = new TurnAggregator(900);
    const held = aggregator.ingest("Friday at");
    expect(held.action).toBe("hold");
    expect(held.holdMs).toBe(900);
    const flushed = aggregator.ingest("2 PM");
    expect(flushed.action).toBe("flush");
    expect(flushed.text).toBe("Friday at 2 PM");
    expect(flushed.held).toBe(true);
  });

  it("flushes the buffer when the hold window expires", () => {
    const aggregator = new TurnAggregator();
    aggregator.ingest("I need to");
    const flushed = aggregator.flush();
    expect(flushed?.text).toBe("I need to");
    expect(aggregator.peek()).toBe("");
  });
});
