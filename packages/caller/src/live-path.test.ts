import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { assertDestinationAllowed, normalizeE164, parseAllowlist } from "./allowlist.js";
import { authorizeCallerRequest } from "./auth.js";
import { BudgetTracker, assertBudget, estimateLiveCost } from "./cost.js";
import { createFakeTwilioApi, sendFakeAgentAudio } from "./fake-twilio.js";
import { expandMatrix, runLiveMatrix } from "./live-run.js";
import { FRAME_SAMPLES } from "./mulaw.js";
import { PHARMACY_SCENARIO, RESCHEDULE_SCENARIO } from "./personas.js";
import { SPEECH_ENGINE, espeakAvailable, renderSpeechTurnFrames, speakableText } from "./speech.js";
import { startCallerServer } from "./server.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe("allowlist and auth", () => {
  it("normalizes and enforces an explicit destination allowlist", () => {
    expect(normalizeE164("1 (555) 555-0199")).toBe("+15555550199");
    expect(parseAllowlist("+15555550199, +15555550100")).toEqual(["+15555550199", "+15555550100"]);
    expect(() => assertDestinationAllowed("+15555550199", [])).toThrow(/explicit allowlist/);
    expect(() => assertDestinationAllowed("+15555550111", ["+15555550199"])).toThrow(/not on the allowlist/);
    expect(() => assertDestinationAllowed("+15555550199", ["+15555550199"])).not.toThrow();
  });

  it("authorizes caller tokens with timing-safe compare", () => {
    expect(authorizeCallerRequest("secret", "secret")).toBe(true);
    expect(authorizeCallerRequest("nope", "secret")).toBe(false);
    expect(authorizeCallerRequest(undefined, "secret")).toBe(false);
  });
});

describe("budget tracker", () => {
  it("stops when the next call would exceed the cap", () => {
    const estimate = estimateLiveCost(2);
    expect(() => assertBudget(estimate, estimate.usd - 0.01)).toThrow(/exceeds/);
    const tracker = new BudgetTracker(estimateLiveCost(1).usd);
    expect(tracker.canAffordNext()).toBe(true);
    tracker.recordCall();
    expect(tracker.canAffordNext()).toBe(false);
    expect(() => tracker.assertCanAffordNext()).toThrow(/Budget exhausted/);
  });
});

describe("matrix expansion", () => {
  it("covers 4 modes × 8 personas × 2 scenarios, and supports smoke/subset", () => {
    expect(expandMatrix({}).length).toBe(4 * 8 * 2);
    expect(expandMatrix({ smoke: true })).toEqual([
      { mode: "adaptive", persona: "fluent", scenario: RESCHEDULE_SCENARIO },
    ]);
    expect(
      expandMatrix({
        modes: ["default", "patient"],
        personas: ["fluent"],
        scenarios: [PHARMACY_SCENARIO],
      }).length,
    ).toBe(2);
  });
});

describe("caller server security and TwiML", () => {
  it("rejects unauthenticated twiml when a token is configured", async () => {
    const server = await startCallerServer({
      host: "127.0.0.1",
      port: 0,
      authToken: "test-token",
      allowUnauthenticated: false,
      forceFallbackSpeech: true,
      realtime: false,
    });
    const denied = await fetch(`http://127.0.0.1:${server.port}/twiml?persona=fluent`);
    expect(denied.status).toBe(401);
    const ok = await fetch(
      `http://127.0.0.1:${server.port}/twiml?persona=fluent&scenario=pharmacy-refill&mode=patient&token=test-token`,
    );
    expect(ok.status).toBe(200);
    const xml = await ok.text();
    expect(xml).toContain("<Stream");
    expect(xml).toContain("persona");
    expect(xml).toContain("pharmacy-refill");
    await server.close();
  });
});

describe("live media session turn-taking", () => {
  it("waits for agent audio, then plays intelligible caller frames for both scenarios", async () => {
    const server = await startCallerServer({
      host: "127.0.0.1",
      port: 0,
      allowUnauthenticated: true,
      forceFallbackSpeech: true,
      realtime: false,
      maxCallMs: 15_000,
    });

    for (const scenario of [RESCHEDULE_SCENARIO, PHARMACY_SCENARIO]) {
      const socket = new WebSocket(
        `ws://127.0.0.1:${server.port}/stream?persona=fluent&scenario=${scenario.id}`,
      );
      await new Promise<void>((resolve, reject) => {
        socket.once("open", () => resolve());
        socket.once("error", reject);
      });

      let mediaCount = 0;
      socket.on("message", (data) => {
        const message = JSON.parse(String(data)) as { event?: string };
        if (message.event === "media") mediaCount += 1;
      });

      socket.send(
        JSON.stringify({
          event: "start",
          streamSid: "MZ-TEST",
          start: { streamSid: "MZ-TEST", callSid: `CA-${scenario.id}` },
        }),
      );

      // No media until the agent "speaks".
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(mediaCount).toBe(0);

      await sendFakeAgentAudio(socket, "MZ-TEST", 400);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(mediaCount).toBeGreaterThan(0);

      // Drive remaining agent turns quickly (short replies → may reprompt; use longer bursts).
      for (let i = 0; i < 8; i += 1) {
        await sendFakeAgentAudio(socket, "MZ-TEST", 1800);
        await new Promise((resolve) => setTimeout(resolve, 30));
      }

      socket.send(JSON.stringify({ event: "stop", streamSid: "MZ-TEST" }));
      await new Promise((resolve) => setTimeout(resolve, 50));
      socket.close();

      const session = server.sessions.get(`CA-${scenario.id}`);
      expect(session).toBeTruthy();
      expect(session!.outboundSpeechFrames).toBeGreaterThan(0);
      expect(session!.inboundSpeechFrames).toBeGreaterThan(0);
    }

    await server.close();
  }, 30000);
});

describe("live matrix against Twilio fake", () => {
  it("scores happy-path cells and records results as live_pstn", async () => {
    const logDir = tempDir("callcheck-live-logs-");

    const writeTrace = (callSid: string) => {
      const base = Date.now();
      const lines = [
        { tsMs: base, type: "setup", callSid },
        { tsMs: base + 100, type: "agent_turn", callSid, text: "greeting" },
        { tsMs: base + 500, type: "prompt", callSid, text: "My reference is REF-1042", last: true },
        { tsMs: base + 800, type: "agent_turn", callSid, text: "confirm" },
        { tsMs: base + 1200, type: "prompt", callSid, text: "yes", last: true },
        { tsMs: base + 1500, type: "agent_turn", callSid, text: "slot?" },
        { tsMs: base + 2000, type: "prompt", callSid, text: "Friday at 2 PM", last: true },
        { tsMs: base + 2400, type: "agent_turn", callSid, text: "confirm booking" },
        { tsMs: base + 2800, type: "prompt", callSid, text: "yes", last: true },
        {
          tsMs: base + 3200,
          type: "tool_call",
          callSid,
          name: "reschedule_appointment",
          result: { reference: "REF-1042", day: "Friday", time: "2:00 PM" },
        },
        { tsMs: base + 3300, type: "hangup", callSid },
      ];
      fs.writeFileSync(
        path.join(logDir, `${callSid}.jsonl`),
        `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
      );
    };

    const api = createFakeTwilioApi({
      autoCompleteMs: 80,
      onCreate: async (call) => {
        setTimeout(() => writeTrace(call.sid), 40);
      },
    });

    const result = await runLiveMatrix({
      cells: expandMatrix({
        modes: ["default", "patient"],
        personas: ["fluent"],
        scenarios: [RESCHEDULE_SCENARIO],
      }),
      accountSid: "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      authToken: "token",
      from: "+15555550100",
      to: "+15555550199",
      callerTwimlBaseUrl: "https://caller.test/twiml",
      agentLogDir: logDir,
      maxCostUsd: 25,
      maxCallSeconds: 5,
      maxRetries: 0,
      allowlist: ["+15555550199"],
      fetchImpl: api.fetchImpl,
      settleMs: 120,
      pollMs: 20,
    });

    expect(result.report.mode).toBe("live_pstn");
    expect(result.scored.length).toBe(2);
    expect(result.failures).toEqual([]);
    expect(result.report.cost?.spentUsd).toBeGreaterThan(0);
    expect(api.calls.size).toBe(2);
  }, 20000);

  it("records disallowed numbers, budget exhaustion, timeouts, and missing traces", async () => {
    const logDir = tempDir("callcheck-live-fail-");

    await expect(
      runLiveMatrix({
        cells: expandMatrix({ smoke: true }),
        accountSid: "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
        authToken: "token",
        from: "+15555550100",
        to: "+15555550999",
        callerTwimlBaseUrl: "https://caller.test/twiml",
        agentLogDir: logDir,
        maxCostUsd: 25,
        allowlist: ["+15555550199"],
        fetchImpl: createFakeTwilioApi().fetchImpl,
      }),
    ).rejects.toThrow(/not on the allowlist/);

    const tinyBudget = estimateLiveCost(1).usd;
    const budgetResult = await runLiveMatrix({
      cells: expandMatrix({
        modes: ["default", "patient"],
        personas: ["fluent"],
        scenarios: [RESCHEDULE_SCENARIO],
      }),
      accountSid: "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      authToken: "token",
      from: "+15555550100",
      to: "+15555550199",
      callerTwimlBaseUrl: "https://caller.test/twiml",
      agentLogDir: logDir,
      maxCostUsd: tinyBudget,
      maxCallSeconds: 3,
      maxRetries: 0,
      allowlist: ["+15555550199"],
      fetchImpl: createFakeTwilioApi({ autoCompleteMs: 60 }).fetchImpl,
      settleMs: 40,
      pollMs: 15,
    });
    expect(budgetResult.report.mode).toBe("live_pstn");
    expect(budgetResult.failures.some((row) => row.status === "budget_exhausted")).toBe(true);

    const missing = await runLiveMatrix({
      cells: expandMatrix({ smoke: true }),
      accountSid: "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      authToken: "token",
      from: "+15555550100",
      to: "+15555550199",
      callerTwimlBaseUrl: "https://caller.test/twiml",
      agentLogDir: logDir,
      maxCostUsd: 25,
      maxCallSeconds: 3,
      maxRetries: 0,
      allowlist: ["+15555550199"],
      fetchImpl: createFakeTwilioApi({ autoCompleteMs: 50 }).fetchImpl,
      settleMs: 30,
      pollMs: 10,
    });
    expect(missing.failures[0]?.status).toBe("missing_trace");
    expect(missing.report.mode).toBe("live_pstn");
  }, 20000);

  it("records failed Twilio calls without labeling them simulated", async () => {
    const logDir = tempDir("callcheck-live-twilio-fail-");
    const api = createFakeTwilioApi({ failTo: "+15555550199" });
    const result = await runLiveMatrix({
      cells: expandMatrix({ smoke: true }),
      accountSid: "ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      authToken: "token",
      from: "+15555550100",
      to: "+15555550199",
      callerTwimlBaseUrl: "https://caller.test/twiml",
      agentLogDir: logDir,
      maxCostUsd: 25,
      maxRetries: 0,
      allowlist: ["+15555550199"],
      fetchImpl: api.fetchImpl,
    });
    expect(result.report.mode).toBe("live_pstn");
    expect(result.failures[0]?.status).toBe("failed");
    expect(result.scored).toEqual([]);
  });
});

describe("synthetic speech intelligibility", () => {
  it("expands codes into spoken digits", () => {
    expect(speakableText("My reference is REF-1042")).toContain("one");
    expect(speakableText("RX-4401")).toContain("four");
    expect(SPEECH_ENGINE.license).toContain("GPL");
  });

  it("renders non-tone speech frames with espeak-ng when available", () => {
    const frames = renderSpeechTurnFrames(
      {
        id: "identify",
        intendedText: "My reference is REF-1042",
        segments: [{ text: "My reference is REF-1042", kind: "speech", durationMs: 1400 }],
      },
      { forceFallback: !espeakAvailable() },
    );
    expect(frames[0]).toHaveLength(FRAME_SAMPLES);
    expect(frames.some((frame) => frame.some((byte) => byte !== 0xff))).toBe(true);
  });

  it(
    "is recognized by a local ASR for key words when vosk model is present",
    async () => {
      const modelDir = process.env.VOSK_MODEL_PATH ?? "/tmp/vosk-model/model";
      if (!fs.existsSync(modelDir) || !espeakAvailable()) {
        return;
      }
      const { spawnSync } = await import("node:child_process");
      const dir = tempDir("callcheck-asr-");
      const wav = path.join(dir, "utt.wav");
      const raw = path.join(dir, "utt.s16");
      const spoken = speakableText("My reference is REF-1042. Friday at 2 PM. Yes.");
      const espeak = spawnSync(
        "espeak-ng",
        ["-v", "en-us", "-s", "130", "-g", "8", "-w", wav, spoken],
        { encoding: "utf8" },
      );
      expect(espeak.status).toBe(0);
      const sox = spawnSync(
        "sox",
        [wav, "-t", "raw", "-r", "16000", "-c", "1", "-e", "signed", "-b", "16", raw],
        { encoding: "utf8" },
      );
      expect(sox.status).toBe(0);
      const script = `
from vosk import Model, KaldiRecognizer
import json, sys
model = Model(sys.argv[1])
rec = KaldiRecognizer(model, 16000)
pcm = open(sys.argv[2], "rb").read()
text = []
step = 8000
for i in range(0, len(pcm), step):
    chunk = pcm[i:i+step]
    if rec.AcceptWaveform(chunk):
        text.append(json.loads(rec.Result()).get("text",""))
text.append(json.loads(rec.FinalResult()).get("text",""))
print(" ".join(t for t in text if t))
`;
      const asr = spawnSync("python3", ["-c", script, modelDir, raw], { encoding: "utf8" });
      expect(asr.status).toBe(0);
      const transcript = (asr.stdout || "").toLowerCase();
      expect(transcript).toMatch(/reference/);
      expect(transcript).toMatch(/friday|two|yes|one|zero/);
    },
    60000,
  );
});
