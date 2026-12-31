import { describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { createOutboundCall } from "./outbound.js";
import { FRAME_SAMPLES, framesForDuration, linearToMulaw, silenceFrame } from "./mulaw.js";
import { renderTurnFrames, RESCHEDULE_SCENARIO, PHARMACY_SCENARIO } from "./personas.js";
import { applyLineNoise, framesFromMulaw, loadAudioFixture, writeMulawFixture } from "./fixtures.js";
import { assertBudget, estimateLiveCost, parseMaxCostUsd } from "./cost.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startCallerServer } from "./server.js";
import { buildCallerTwiml } from "./twiml.js";
import { runDryRunSuite } from "./dry-run.js";

describe("μ-law frames", () => {
  it("encodes silence as 160-byte 0xFF frames", () => {
    const frame = silenceFrame();
    expect(frame).toHaveLength(FRAME_SAMPLES);
    expect(frame.every((byte) => byte === 0xff)).toBe(true);
    expect(linearToMulaw(0)).toBe(0xff);
  });

  it("renders a 3s block as silence frames between speech", () => {
    const slot = RESCHEDULE_SCENARIO.turnsFor("block-3s").find((turn) => turn.id === "slot");
    expect(slot?.blockMs).toBe(3000);
    const frames = renderTurnFrames(slot!);
    const silence = framesForDuration(3000, "silence");
    expect(silence).toHaveLength(150);
    expect(frames.length).toBeGreaterThan(silence.length);
  });
});

describe("audio fixtures and budget guard", () => {
  it("loads a μ-law fixture as 160-byte frames and can mix line noise", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "callcheck-fix-"));
    const file = path.join(dir, "tone.ulaw");
    const frames = renderTurnFrames(RESCHEDULE_SCENARIO.turnsFor("fluent")[0]!);
    writeMulawFixture(file, frames);
    const loaded = loadAudioFixture(file);
    expect(loaded[0]).toHaveLength(160);
    const noisy = loadAudioFixture(file, { noiseDbFs: -50, seed: 7 });
    expect(noisy.length).toBe(loaded.length);
    expect(applyLineNoise(Buffer.concat(loaded), -50, 7).length).toBe(Buffer.concat(loaded).length);
    expect(framesFromMulaw(Buffer.concat(loaded)).length).toBe(loaded.length);
  });

  it("estimates live cost and refuses to overspend the cap", () => {
    const estimate = estimateLiveCost(64);
    expect(estimate.usd).toBeGreaterThan(0);
    expect(() => assertBudget(estimate, 0.01)).toThrow(/exceeds/);
    expect(parseMaxCostUsd(["--max-cost-usd", "25"])).toBe(25);
    expect(PHARMACY_SCENARIO.expectedSlots.rx).toBe("RX-4401");
  });
});

describe("caller TwiML and outbound trigger", () => {
  it("returns bidirectional Stream TwiML", () => {
    const xml = buildCallerTwiml("wss://caller.example/stream", { persona: "fluent" });
    expect(xml).toContain("<Connect>");
    expect(xml).toContain('<Stream url="wss://caller.example/stream">');
    expect(xml).toContain('name="persona"');
  });

  it("posts an outbound call without placing a real request", async () => {
    const fetchImpl: typeof fetch = async (input, init) => {
      expect(String(input)).toContain("/Calls.json");
      expect(String(init?.body)).toContain("To=%2B15555550199");
      return new Response(JSON.stringify({ sid: "CA123", status: "queued" }), { status: 201 });
    };
    const result = await createOutboundCall({
      accountSid: "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      authToken: "token",
      from: "+15555550100",
      to: "+15555550199",
      twimlUrl: "https://example.test/caller-twiml",
      fetchImpl,
    });
    expect(result.callSid).toBe("CA123");
  });
});

describe("Media Streams server", () => {
  it("plays PCMU frames after agent audio (turn-taking)", async () => {
    const { sendFakeAgentAudio } = await import("./fake-twilio.js");
    const server = await startCallerServer({
      host: "127.0.0.1",
      port: 0,
      allowUnauthenticated: true,
      forceFallbackSpeech: true,
      realtime: false,
    });
    const socket = new WebSocket(`ws://127.0.0.1:${server.port}/stream?persona=fluent`);
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", reject);
    });
    const firstMedia = new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no media")), 5000);
      socket.on("message", (data) => {
        const message = JSON.parse(String(data)) as Record<string, unknown>;
        if (message.event === "media") {
          clearTimeout(timer);
          resolve(message);
        }
      });
    });
    socket.send(
      JSON.stringify({
        event: "start",
        streamSid: "MZ123",
        start: { streamSid: "MZ123", callSid: "CA123" },
      }),
    );
    await sendFakeAgentAudio(socket, "MZ123", 500);
    const media = await firstMedia;
    const payload = (media.media as { payload: string }).payload;
    expect(Buffer.from(payload, "base64")).toHaveLength(FRAME_SAMPLES);
    socket.close();
    await server.close();
  });
});

describe("dry-run against the CallCheck Line", () => {
  it("shows default barging a 3s block while patient waits", async () => {
    const calls = await runDryRunSuite({
      modes: ["default", "patient"],
      personas: ["block-3s"],
      scenarios: [RESCHEDULE_SCENARIO],
      repeats: 1,
    });
    const baseline = calls.find((call) => call.stack === "default");
    const patient = calls.find((call) => call.stack === "patient");
    expect(baseline?.metrics.prematureBargeIn).toBe(true);
    expect(baseline?.metrics.turnSplit).toBe(true);
    expect(patient?.metrics.prematureBargeIn).toBe(false);
    expect(patient?.metrics.blockSurvived).toBe(true);
    expect(patient?.metrics.taskSuccess).toBe(true);
  }, 20000);
});
