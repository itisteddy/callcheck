import fs from "node:fs";
import path from "node:path";

export type TelemetryEventType =
  | "setup"
  | "prompt"
  | "partial"
  | "interrupt"
  | "dtmf"
  | "config_switch"
  | "turn_hold"
  | "agent_turn"
  | "tool_call"
  | "speaker"
  | "info"
  | "error"
  | "hangup";

export interface TelemetryEvent {
  ts: string;
  tsMs: number;
  callSid: string;
  sessionId?: string;
  type: TelemetryEventType;
  mode?: string;
  [key: string]: unknown;
}

export interface CallSummary {
  callSid: string;
  sessionId?: string;
  mode?: string;
  startedAt: string;
  endedAt?: string;
  eventCount: number;
  adaptiveSwitched: boolean;
}

export class TelemetryLogger {
  private events = new Map<string, TelemetryEvent[]>();
  private summaries = new Map<string, CallSummary>();

  constructor(private readonly logDir: string) {
    fs.mkdirSync(this.logDir, { recursive: true });
  }

  record(event: Omit<TelemetryEvent, "ts" | "tsMs"> & { tsMs?: number }): TelemetryEvent {
    const tsMs = event.tsMs ?? Date.now();
    const full = {
      ...event,
      ts: new Date(tsMs).toISOString(),
      tsMs,
    } as TelemetryEvent;
    const list = this.events.get(full.callSid) ?? [];
    list.push(full);
    this.events.set(full.callSid, list);

    const summary = this.summaries.get(full.callSid) ?? {
      callSid: full.callSid,
      sessionId: full.sessionId,
      mode: typeof full.mode === "string" ? full.mode : undefined,
      startedAt: full.ts,
      eventCount: 0,
      adaptiveSwitched: false,
    };
    summary.eventCount = list.length;
    if (full.sessionId) summary.sessionId = full.sessionId;
    if (typeof full.mode === "string") summary.mode = full.mode;
    if (full.type === "config_switch") summary.adaptiveSwitched = true;
    if (full.type === "hangup") summary.endedAt = full.ts;
    this.summaries.set(full.callSid, summary);

    const file = path.join(this.logDir, `${full.callSid}.jsonl`);
    fs.appendFileSync(file, `${JSON.stringify(full)}\n`, "utf8");
    return full;
  }

  listCalls(): CallSummary[] {
    return [...this.summaries.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  getEvents(callSid: string): TelemetryEvent[] {
    return [...(this.events.get(callSid) ?? [])];
  }

  readJsonl(callSid: string): TelemetryEvent[] {
    const file = path.join(this.logDir, `${callSid}.jsonl`);
    if (!fs.existsSync(file)) return this.getEvents(callSid);
    return fs
      .readFileSync(file, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as TelemetryEvent);
  }

  loadFromDisk(): void {
    if (!fs.existsSync(this.logDir)) return;
    for (const file of fs.readdirSync(this.logDir)) {
      if (!file.endsWith(".jsonl")) continue;
      const callSid = file.replace(/\.jsonl$/, "");
      const events = this.readJsonl(callSid);
      this.events.set(callSid, events);
      if (events[0]) {
        const last = events[events.length - 1]!;
        this.summaries.set(callSid, {
          callSid,
          sessionId: events.find((event) => event.sessionId)?.sessionId,
          mode: events.find((event) => typeof event.mode === "string")?.mode as string | undefined,
          startedAt: events[0].ts,
          endedAt: last.type === "hangup" ? last.ts : undefined,
          eventCount: events.length,
          adaptiveSwitched: events.some((event) => event.type === "config_switch"),
        });
      }
    }
  }
}
