import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TelemetryLogger } from "./logger.js";

describe("JSONL telemetry", () => {
  it("writes one JSON object per event and can reload the trace", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "callcheck-"));
    const logger = new TelemetryLogger(dir);
    logger.record({ callSid: "CA123", type: "setup", mode: "adaptive" });
    logger.record({ callSid: "CA123", type: "prompt", text: "hello", mode: "adaptive" });
    logger.record({ callSid: "CA123", type: "hangup", reason: "done", mode: "adaptive" });

    const raw = fs.readFileSync(path.join(dir, "CA123.jsonl"), "utf8").trim().split("\n");
    expect(raw).toHaveLength(3);
    const parsed = raw.map((line) => JSON.parse(line) as { type: string; ts: string });
    expect(parsed.map((event) => event.type)).toEqual(["setup", "prompt", "hangup"]);
    expect(parsed[0]?.ts).toMatch(/T/);

    const reloaded = new TelemetryLogger(dir);
    reloaded.loadFromDisk();
    expect(reloaded.listCalls()[0]?.callSid).toBe("CA123");
    expect(reloaded.getEvents("CA123")).toHaveLength(3);
  });
});
