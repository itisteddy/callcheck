import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { bookingStore } from "./booking/store.js";
import { startServer, type RunningServer } from "./server.js";

const servers: RunningServer[] = [];

afterEach(async () => {
  bookingStore.reset();
  while (servers.length) {
    const running = servers.pop();
    await running?.close();
  }
});

async function boot(mode: "default" | "turn_detection" | "patient" | "adaptive" = "adaptive") {
  const logDir = fs.mkdtempSync(path.join(os.tmpdir(), "callcheck-logs-"));
  const running = await startServer({
    host: "127.0.0.1",
    port: 0,
    mode,
    mockLlm: true,
    llmProvider: "mock",
    logDir,
    allowInsecureWs: true,
    scorecardDir: path.resolve("apps/scorecard"),
    benchmarkPath: path.join(logDir, "missing-benchmark.json"),
  });
  servers.push(running);
  return running;
}

class Inbox {
  private readonly queue: Record<string, unknown>[] = [];
  private waiter:
    | {
        resolve: (message: Record<string, unknown>) => void;
        reject: (error: Error) => void;
        timer: NodeJS.Timeout;
      }
    | undefined;

  constructor(socket: WebSocket) {
    socket.on("message", (data) => {
      const message = JSON.parse(String(data)) as Record<string, unknown>;
      if (this.waiter) {
        const waiter = this.waiter;
        this.waiter = undefined;
        clearTimeout(waiter.timer);
        waiter.resolve(message);
        return;
      }
      this.queue.push(message);
    });
  }

  next(timeoutMs = 4000): Promise<Record<string, unknown>> {
    const queued = this.queue.shift();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiter = undefined;
        reject(new Error("Timed out waiting for ConversationRelay message"));
      }, timeoutMs);
      this.waiter = { resolve, reject, timer };
    });
  }

  async waitFor(
    predicate: (message: Record<string, unknown>) => boolean,
    timeoutMs = 4000,
  ): Promise<Record<string, unknown>[]> {
    const collected: Record<string, unknown>[] = [];
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const message = await this.next(timeoutMs - (Date.now() - started));
      collected.push(message);
      if (predicate(message)) return collected;
    }
    throw new Error(`Timed out. Got: ${JSON.stringify(collected)}`);
  }
}

const inboxes = new WeakMap<WebSocket, Inbox>();

async function connect(port: number): Promise<WebSocket> {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  inboxes.set(socket, new Inbox(socket));
  await new Promise<void>((resolve, reject) => {
    socket.once("open", () => resolve());
    socket.once("error", reject);
  });
  return socket;
}

function waitFor(
  socket: WebSocket,
  predicate: (message: Record<string, unknown>) => boolean,
  timeoutMs = 4000,
): Promise<Record<string, unknown>[]> {
  const inbox = inboxes.get(socket);
  if (!inbox) throw new Error("Socket inbox missing");
  return inbox.waitFor(predicate, timeoutMs);
}

async function setupCall(socket: WebSocket, mode: string, callSid: string) {
  socket.send(
    JSON.stringify({
      type: "setup",
      sessionId: `VX-${callSid}`,
      callSid,
      from: "+15555550100",
      to: "+15555550101",
      direction: "inbound",
      customParameters: { mode },
    }),
  );
  return waitFor(socket, (message) => message.type === "text");
}

describe("TwiML webhook", () => {
  it.each(["default", "turn_detection", "patient", "adaptive"] as const)(
    "returns ConversationRelay TwiML for %s",
    async (mode) => {
      const running = await boot(mode);
      const response = await fetch(`http://127.0.0.1:${running.port}/twiml?mode=${mode}`);
      const xml = await response.text();
      expect(response.headers.get("content-type")).toMatch(/xml/);
      expect(xml).toContain("<Connect");
      expect(xml).toContain("<ConversationRelay");
      expect(xml).toContain(`value="${mode}"`);
      if (mode === "default" || mode === "adaptive") {
        expect(xml).toContain('turnDetection="false"');
      } else {
        expect(xml).toContain('turnDetection="true"');
      }
    },
  );
});

describe("ConversationRelay WebSocket protocol", () => {
  it("handles setup, prompt, interrupt, and dtmf", async () => {
    const running = await boot("default");
    const socket = await connect(running.port);
    const greeting = await setupCall(socket, "default", "CA-PROTO");
    expect(String(greeting.at(-1)?.token)).toMatch(/CallCheck Clinic/);

    socket.send(
      JSON.stringify({
        type: "interrupt",
        utteranceUntilInterrupt: "Hello, you've reached",
        durationUntilInterruptMs: 420,
      }),
    );
    socket.send(JSON.stringify({ type: "dtmf", digit: "1" }));
    socket.send(JSON.stringify({ type: "dtmf", digit: "0" }));
    socket.send(JSON.stringify({ type: "dtmf", digit: "4" }));
    socket.send(JSON.stringify({ type: "dtmf", digit: "2" }));

    const afterLookup = await waitFor(socket, (message) => message.type === "text");
    expect(String(afterLookup.at(-1)?.token)).toMatch(/Alex Rivera/);

    socket.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "yes",
        last: true,
        lang: "en-US",
      }),
    );
    const afterConfirm = await waitFor(socket, (message) => message.type === "text");
    expect(String(afterConfirm.at(-1)?.token)).toMatch(/day and time/i);

    socket.close();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const events = running.telemetry.readJsonl("CA-PROTO");
    expect(events.some((event) => event.type === "setup")).toBe(true);
    expect(events.some((event) => event.type === "interrupt")).toBe(true);
    expect(events.some((event) => event.type === "dtmf")).toBe(true);
    expect(events.some((event) => event.type === "agent_turn")).toBe(true);
    expect(events.some((event) => event.type === "hangup")).toBe(true);
  });

  it("switches Adaptive to Patient after disfluent speech and writes JSONL", async () => {
    const running = await boot("adaptive");
    const socket = await connect(running.port);
    await setupCall(socket, "adaptive", "CA-ADAPT");
    socket.send(JSON.stringify({ type: "info", name: "agentSpeaking", value: "off" }));

    socket.send(
      JSON.stringify({
        type: "prompt",
        voicePrompt: "I I I need to reschedule",
        last: true,
        lang: "en-US",
        turnState: "end",
      }),
    );

    const replies = await waitFor(
      socket,
      (message) => message.type === "text" && String(message.token).includes("Take your time"),
    );
    const followUp = await waitFor(
      socket,
      (message) => message.type === "text" && String(message.token).includes("reference"),
    );
    replies.push(...followUp);
    const config = replies.find((message) => message.type === "config");
    expect(config).toBeTruthy();
    const session = config?.session as Record<string, unknown>;
    expect(session.turnDetection).toBe(true);
    expect(session.turnMinSilence).toBe(1200);
    expect(session.eotThreshold).toBe(0.85);
    expect(session.speechTimeout).toBe(5000);
    expect(session.interruptSensitivity).toBe("low");
    expect(session.ignoreBackchannel).toBe(true);

    socket.close();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const events = running.telemetry.readJsonl("CA-ADAPT");
    expect(events.some((event) => event.type === "config_switch")).toBe(true);
    expect(events.some((event) => event.type === "prompt")).toBe(true);
  });

  it("completes a mock reschedule over the WebSocket", async () => {
    const running = await boot("patient");
    const socket = await connect(running.port);
    await setupCall(socket, "patient", "CA-BOOK");

    const say = async (voicePrompt: string, untilEnd = false) => {
      socket.send(JSON.stringify({ type: "prompt", voicePrompt, last: true, lang: "en-US" }));
      return waitFor(
        socket,
        (message) => (untilEnd ? message.type === "end" : message.type === "text"),
      );
    };

    expect(String((await say("REF-1042")).find((message) => message.type === "text")?.token)).toMatch(
      /Alex Rivera/,
    );
    expect(String((await say("yes")).find((message) => message.type === "text")?.token)).toMatch(
      /day and time/i,
    );
    expect(String((await say("Friday at 2 PM")).find((message) => message.type === "text")?.token)).toMatch(
      /Friday/,
    );
    const done = await say("yes", true);
    expect(done.some((message) => message.type === "end")).toBe(true);
    expect(done.some((message) => message.type === "text")).toBe(true);
    expect(bookingStore.lookup({ reference: "REF-1042" })?.day).toBe("Friday");
    socket.close();
  });
});

describe("dashboard and scorecard APIs", () => {
  it("serves the landing page, presets, and placeholder scorecard schema", async () => {
    const running = await boot();
    const home = await fetch(`http://127.0.0.1:${running.port}/`);
    expect(await home.text()).toContain("CallCheck");

    const presets = await fetch(`http://127.0.0.1:${running.port}/api/presets`).then((res) => res.json());
    expect(Object.keys(presets.presets)).toEqual([
      "default",
      "turn_detection",
      "patient",
      "adaptive",
    ]);

    const scorecard = await fetch(`http://127.0.0.1:${running.port}/api/scorecard`).then((res) =>
      res.json(),
    );
    expect(scorecard.rows).toHaveLength(4);
    expect(scorecard.rows[0].metrics).toHaveProperty("taskSuccess");
    expect(scorecard.rows[0].status).toBe("placeholder");

    const healthz = await fetch(`http://127.0.0.1:${running.port}/healthz`).then((res) => res.json());
    expect(healthz.ok).toBe(true);
  });
});

describe("turn aggregator and pharmacy scenario", () => {
  it("holds an incomplete final and merges the continuation", async () => {
    const running = await boot("patient");
    const socket = await connect(running.port);
    await setupCall(socket, "patient", "CA-HOLD");
    socket.send(JSON.stringify({ type: "prompt", voicePrompt: "REF-1042", last: true, lang: "en-US" }));
    await waitFor(socket, (message) => message.type === "text");
    socket.send(JSON.stringify({ type: "prompt", voicePrompt: "yes", last: true, lang: "en-US" }));
    await waitFor(socket, (message) => message.type === "text");

    socket.send(JSON.stringify({ type: "prompt", voicePrompt: "Friday at", last: true, lang: "en-US" }));
    await new Promise((resolve) => setTimeout(resolve, 120));
    socket.send(JSON.stringify({ type: "prompt", voicePrompt: "2 PM", last: true, lang: "en-US" }));
    const reply = await waitFor(socket, (message) => message.type === "text");
    expect(String(reply.at(-1)?.token)).toMatch(/Friday/);
    socket.close();
  });

  it("completes a pharmacy refill and accepts DTMF pickup slots", async () => {
    const logDir = fs.mkdtempSync(path.join(os.tmpdir(), "callcheck-rx-"));
    const running = await startServer({
      host: "127.0.0.1",
      port: 0,
      mode: "patient",
      scenario: "pharmacy-refill",
      mockLlm: true,
      llmProvider: "mock",
      logDir,
      allowInsecureWs: true,
      scorecardDir: path.resolve("apps/scorecard"),
      benchmarkPath: path.join(logDir, "missing-benchmark.json"),
    });
    servers.push(running);
    const socket = await connect(running.port);
    socket.send(
      JSON.stringify({
        type: "setup",
        sessionId: "VX-RX",
        callSid: "CA-RX",
        from: "+15555550100",
        to: "+15555550101",
        direction: "inbound",
        customParameters: { mode: "patient", scenario: "pharmacy-refill" },
      }),
    );
    const greeting = await waitFor(socket, (message) => message.type === "text");
    expect(String(greeting.at(-1)?.token)).toMatch(/Pharmacy/);

    socket.send(JSON.stringify({ type: "prompt", voicePrompt: "RX-4401", last: true, lang: "en-US" }));
    expect(String((await waitFor(socket, (message) => message.type === "text")).at(-1)?.token)).toMatch(
      /metformin/,
    );
    socket.send(JSON.stringify({ type: "prompt", voicePrompt: "yes", last: true, lang: "en-US" }));
    await waitFor(socket, (message) => message.type === "text");
    socket.send(JSON.stringify({ type: "dtmf", digit: "5" }));
    socket.send(JSON.stringify({ type: "dtmf", digit: "8" }));
    expect(String((await waitFor(socket, (message) => message.type === "text")).at(-1)?.token)).toMatch(
      /Friday/,
    );
    socket.send(JSON.stringify({ type: "prompt", voicePrompt: "yes", last: true, lang: "en-US" }));
    const done = await waitFor(socket, (message) => message.type === "end");
    expect(done.some((message) => message.type === "end")).toBe(true);
    socket.close();
  });

  it("selects a mode from DTMF during the spoken menu", async () => {
    const running = await boot("adaptive");
    const socket = await connect(running.port);
    socket.send(
      JSON.stringify({
        type: "setup",
        sessionId: "VX-MENU",
        callSid: "CA-MENU",
        customParameters: { mode: "menu" },
      }),
    );
    await waitFor(socket, (message) => message.type === "text");
    socket.send(JSON.stringify({ type: "dtmf", digit: "3" }));
    const after = await waitFor(
      socket,
      (message) => message.type === "text" && String(message.token).includes("confirmation reference"),
    );
    expect(after.some((message) => message.type === "config")).toBe(true);
    socket.close();
  });
});
