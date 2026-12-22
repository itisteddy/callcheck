import { describe, expect, it } from "vitest";
import { captureSlots, extractReference, extractTime } from "./slots.js";

describe("slot capture", () => {
  it("reads compact and spoken references", () => {
    expect(extractReference("REF-1042")).toBe("REF-1042");
    expect(extractReference("my reference is 1042")).toBe("REF-1042");
    expect(extractReference("one zero four two")).toBe("REF-1042");
  });

  it("captures day, time, and confirmation", () => {
    const slots = captureSlots("Friday at 2 PM, yes");
    expect(slots.day).toBe("Friday");
    expect(slots.time).toBe("2:00 PM");
    expect(slots.affirmative).toBe(true);
  });

  it("normalizes 2:30 pm", () => {
    expect(extractTime("2:30 pm")).toBe("2:30 PM");
  });

  it("captures prescription numbers and keypad slots", () => {
    expect(captureSlots("refill RX-4401").rx).toBe("RX-4401");
    expect(captureSlots("four four zero one prescription").rx).toBe("RX-4401");
  });
});
