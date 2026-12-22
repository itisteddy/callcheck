import http from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { decodeMediaPayload } from "./mulaw.js";
import { frameHasSpeech, parseStreamEvent, playFrames } from "./media-stream.js";
import { renderTurnFrames, RESCHEDULE_SCENARIO, type PersonaId } from "./personas.js";

export interface CallerServer {
  port: number;
  close: () => Promise<void>;
}

/**
 * Bidirectional Media Streams server for live PSTN test calls.
 * After `start`, it plays the selected persona's μ-law frames and records inbound agent audio.
 */
export async function startCallerServer(options: {
  host?: string;
  port?: number;
  persona?: PersonaId;
} = {}): Promise<CallerServer> {
  const host = options.host ?? "0.0.0.0";
  const port = options.port ?? 0;
  const persona = options.persona ?? "fluent";

  const server = http.createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, service: "callcheck-caller" }));
      return;
    }
    res.writeHead(404);
    res.end("Not found");
  });

  const wss = new WebSocketServer({ noServer: true });
  const sockets = new Set<WebSocket>();
  server.on("upgrade", (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  wss.on("connection", (socket: WebSocket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    let streamSid = "";
    let inboundSpeechFrames = 0;
    socket.on("message", (data) => {
      const event = parseStreamEvent(String(data));
      if (event.event === "start") {
        const start = event.start as { streamSid?: string } | undefined;
        streamSid = String(event.streamSid ?? start?.streamSid ?? "");
        void (async () => {
          for (const turn of RESCHEDULE_SCENARIO.turnsFor(persona)) {
            await playFrames(socket, streamSid, renderTurnFrames(turn), {
              realtime: true,
              markName: turn.id,
            });
          }
        })();
        return;
      }
      if (event.event === "media") {
        const media = event.media as { payload?: string; track?: string } | undefined;
        if (media?.payload && media.track !== "outbound") {
          const frame = decodeMediaPayload(media.payload);
          if (frameHasSpeech(frame)) inboundSpeechFrames += 1;
        }
        return;
      }
      if (event.event === "stop") {
        socket.close();
      }
    });
    socket.on("close", () => {
      void inboundSpeechFrames;
    });
  });

  await new Promise<void>((resolve) => server.listen(port, host, () => resolve()));
  const address = server.address();
  const bound = typeof address === "object" && address ? address.port : port;

  return {
    port: bound,
    close: async () => {
      for (const socket of sockets) socket.terminate();
      sockets.clear();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}
