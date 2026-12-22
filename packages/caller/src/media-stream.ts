import { encodeMediaPayload, FRAME_MS, silenceFrame } from "./mulaw.js";

export interface StreamSocket {
  send(data: string): void;
}

export interface MediaStreamStart {
  streamSid: string;
  callSid: string;
}

export function parseStreamEvent(raw: string): { event: string; [key: string]: unknown } {
  const parsed = JSON.parse(raw) as { event?: string };
  if (!parsed.event) throw new Error("Media Stream message missing event");
  return parsed as { event: string; [key: string]: unknown };
}

export function mediaMessage(streamSid: string, frame: Buffer): string {
  return JSON.stringify({
    event: "media",
    streamSid,
    media: { payload: encodeMediaPayload(frame) },
  });
}

export function markMessage(streamSid: string, name: string): string {
  return JSON.stringify({
    event: "mark",
    streamSid,
    mark: { name },
  });
}

export function clearMessage(streamSid: string): string {
  return JSON.stringify({ event: "clear", streamSid });
}

/**
 * Play PCMU frames onto a bidirectional Media Stream.
 * `realtime` waits 20 ms per frame; dry-run and tests send immediately.
 */
export async function playFrames(
  socket: StreamSocket,
  streamSid: string,
  frames: Buffer[],
  options: { realtime?: boolean; markName?: string } = {},
): Promise<number> {
  for (const frame of frames) {
    socket.send(mediaMessage(streamSid, frame));
    if (options.realtime) {
      await new Promise((resolve) => setTimeout(resolve, FRAME_MS));
    }
  }
  if (options.markName) {
    socket.send(markMessage(streamSid, options.markName));
  }
  return frames.length;
}

export async function playSilence(
  socket: StreamSocket,
  streamSid: string,
  durationMs: number,
  realtime = false,
): Promise<void> {
  const count = Math.max(1, Math.round(durationMs / FRAME_MS));
  const frame = silenceFrame();
  await playFrames(
    socket,
    streamSid,
    Array.from({ length: count }, () => frame),
    { realtime },
  );
}

/** Very small inbound VAD: a frame is speech if any byte is not μ-law silence. */
export function frameHasSpeech(frame: Buffer): boolean {
  for (const byte of frame) {
    if (byte !== 0xff) return true;
  }
  return false;
}
