import { FRAME_SAMPLES, encodeMediaPayload, silenceFrame, toneFrame } from "./mulaw.js";
import type { WebSocket } from "ws";

export interface FakeCallRecord {
  sid: string;
  status: string;
  from: string;
  to: string;
  url: string;
  duration: number;
  hangupRequested?: boolean;
}

/**
 * In-memory Twilio Calls API fake for offline live-path tests.
 * Never contacts api.twilio.com.
 */
export function createFakeTwilioApi(options: {
  onCreate?: (call: FakeCallRecord) => void | Promise<void>;
  /** Advance status after create: queued → ringing → in-progress → completed */
  autoCompleteMs?: number;
  failTo?: string;
} = {}): {
  calls: Map<string, FakeCallRecord>;
  fetchImpl: typeof fetch;
} {
  const calls = new Map<string, FakeCallRecord>();
  let seq = 0;

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();

    if (method === "POST" && /\/Calls\.json$/.test(url)) {
      const body = new URLSearchParams(String(init?.body ?? ""));
      const to = body.get("To") ?? "";
      if (options.failTo && to === options.failTo) {
        return new Response(JSON.stringify({ message: "forced failure" }), { status: 500 });
      }
      seq += 1;
      const sid = `CA-FAKE-${seq.toString().padStart(4, "0")}`;
      const call: FakeCallRecord = {
        sid,
        status: "queued",
        from: body.get("From") ?? "",
        to,
        url: body.get("Url") ?? "",
        duration: 0,
      };
      calls.set(sid, call);
      await options.onCreate?.(call);
      if (options.autoCompleteMs !== undefined) {
        const delay = options.autoCompleteMs;
        setTimeout(() => {
          const row = calls.get(sid);
          if (!row || row.hangupRequested) return;
          row.status = "ringing";
          setTimeout(() => {
            const current = calls.get(sid);
            if (!current || current.hangupRequested) return;
            current.status = "in-progress";
            setTimeout(() => {
              const done = calls.get(sid);
              if (!done) return;
              done.status = "completed";
              done.duration = Math.max(1, Math.round(delay / 1000));
            }, Math.max(20, delay / 3));
          }, Math.max(10, delay / 3));
        }, Math.max(5, delay / 3));
      }
      return new Response(JSON.stringify({ sid, status: call.status }), { status: 201 });
    }

    const statusMatch = url.match(/\/Calls\/([^/.]+)\.json$/);
    if (statusMatch) {
      const sid = decodeURIComponent(statusMatch[1]!);
      const call = calls.get(sid);
      if (!call) return new Response("not found", { status: 404 });
      if (method === "POST") {
        const body = new URLSearchParams(String(init?.body ?? ""));
        if (body.get("Status") === "completed") {
          call.hangupRequested = true;
          call.status = "completed";
        }
        return new Response(JSON.stringify({ sid: call.sid, status: call.status }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          sid: call.sid,
          status: call.status,
          duration: String(call.duration),
        }),
        { status: 200 },
      );
    }

    return new Response(`unexpected fake twilio url ${url}`, { status: 404 });
  };

  return { calls, fetchImpl };
}

/** Play a short burst of inbound “agent” audio onto a Media Stream socket. */
export async function sendFakeAgentAudio(
  socket: WebSocket,
  streamSid: string,
  durationMs = 600,
): Promise<void> {
  const frames = Math.max(1, Math.round(durationMs / 20));
  for (let i = 0; i < frames; i += 1) {
    const frame = i % 7 === 0 ? silenceFrame() : toneFrame(440, 5000, i * FRAME_SAMPLES);
    socket.send(
      JSON.stringify({
        event: "media",
        streamSid,
        media: { track: "inbound", payload: encodeMediaPayload(frame) },
      }),
    );
  }
  // Trailing silence so VAD ends the utterance.
  for (let i = 0; i < 40; i += 1) {
    socket.send(
      JSON.stringify({
        event: "media",
        streamSid,
        media: { track: "inbound", payload: encodeMediaPayload(silenceFrame()) },
      }),
    );
  }
}
