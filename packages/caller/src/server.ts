import http from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { authorizeCallerRequest, extractCallerToken } from "./auth.js";
import { attachLiveSession, type LiveSessionResult } from "./live-session.js";
import { PERSONA_IDS, scenarioById, type PersonaId } from "./personas.js";
import { buildCallerTwiml } from "./twiml.js";

export interface CallerServerOptions {
  host?: string;
  port?: number;
  /** Public wss:// URL Twilio should use for the Media Stream. */
  streamUrl?: string;
  authToken?: string;
  /** When false, requests without a token are rejected even if authToken is unset. */
  allowUnauthenticated?: boolean;
  maxCallMs?: number;
  realtime?: boolean;
  forceFallbackSpeech?: boolean;
  onSessionComplete?: (result: LiveSessionResult) => void;
}

export interface CallerServer {
  port: number;
  host: string;
  /** In-memory session results keyed by CallSid. */
  sessions: Map<string, LiveSessionResult>;
  close: () => Promise<void>;
}

function isPersonaId(value: string): value is PersonaId {
  return (PERSONA_IDS as readonly string[]).includes(value);
}

/**
 * Bidirectional Media Streams server for live PSTN test calls.
 * Serves secured `/twiml` + `/health` and runs turn-taking persona audio on `/stream`.
 */
export async function startCallerServer(options: CallerServerOptions = {}): Promise<CallerServer> {
  const host = options.host ?? "0.0.0.0";
  const port = options.port ?? 0;
  const authToken = options.authToken ?? process.env.CALLER_AUTH_TOKEN;
  const allowUnauthenticated =
    options.allowUnauthenticated ??
    (process.env.CALLER_ALLOW_UNAUTHENTICATED === "1" || (!authToken && process.env.NODE_ENV !== "production"));
  const sessions = new Map<string, LiveSessionResult>();
  const state = { boundPort: port };

  const requireAuth = (req: http.IncomingMessage, res: http.ServerResponse): boolean => {
    if (authToken) {
      const provided = extractCallerToken({
        headers: req.headers as Record<string, string | string[] | undefined>,
        url: req.url,
      });
      if (!authorizeCallerRequest(provided, authToken)) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "Unauthorized" }));
        return false;
      }
      return true;
    }
    if (allowUnauthenticated) return true;
    res.writeHead(503, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: "CALLER_AUTH_TOKEN is not configured" }));
    return false;
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);

    if (req.method === "GET" && (url.pathname === "/health" || url.pathname === "/healthz")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, service: "callcheck-caller", sessions: sessions.size }));
      return;
    }

    if ((req.method === "GET" || req.method === "POST") && url.pathname === "/twiml") {
      if (!requireAuth(req, res)) return;
      const personaParam = url.searchParams.get("persona") ?? "fluent";
      const persona = isPersonaId(personaParam) ? personaParam : "fluent";
      const scenario = scenarioById(url.searchParams.get("scenario") ?? undefined).id;
      const mode = url.searchParams.get("mode") ?? "adaptive";
      const streamBase =
        options.streamUrl ??
        process.env.CALLER_STREAM_URL ??
        `ws://${req.headers.host ?? `127.0.0.1:${state.boundPort}`}/stream`;
      const streamUrl = new URL(streamBase);
      streamUrl.searchParams.set("persona", persona);
      streamUrl.searchParams.set("scenario", scenario);
      streamUrl.searchParams.set("mode", mode);
      if (authToken) streamUrl.searchParams.set("token", authToken);
      const twiml = buildCallerTwiml(streamUrl.toString(), { persona, scenario, mode });
      res.writeHead(200, { "content-type": "text/xml; charset=utf-8" });
      res.end(twiml);
      return;
    }

    if (req.method === "GET" && url.pathname.startsWith("/sessions/")) {
      if (!requireAuth(req, res)) return;
      const callSid = decodeURIComponent(url.pathname.slice("/sessions/".length));
      const result = sessions.get(callSid);
      if (!result) {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "session not found" }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(result));
      return;
    }

    res.writeHead(404);
    res.end("Not found");
  });

  const wss = new WebSocketServer({ noServer: true });
  const sockets = new Set<WebSocket>();

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    if (url.pathname !== "/stream") {
      socket.destroy();
      return;
    }
    if (authToken) {
      const provided = extractCallerToken({
        headers: req.headers as Record<string, string | string[] | undefined>,
        url: req.url,
      });
      if (!authorizeCallerRequest(provided, authToken)) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }
    } else if (!allowUnauthenticated) {
      socket.write("HTTP/1.1 503 Service Unavailable\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  wss.on("connection", (socket: WebSocket, req: http.IncomingMessage) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const personaParam = url.searchParams.get("persona") ?? "fluent";
    const persona = isPersonaId(personaParam) ? personaParam : "fluent";
    const scenario = scenarioById(url.searchParams.get("scenario") ?? undefined);

    void attachLiveSession(socket, {
      persona,
      scenario,
      maxCallMs: options.maxCallMs,
      realtime: options.realtime,
      forceFallbackSpeech: options.forceFallbackSpeech,
    }).then((result) => {
      if (result.callSid) sessions.set(result.callSid, result);
      options.onSessionComplete?.(result);
    });
  });

  await new Promise<void>((resolve) => server.listen(port, host, () => resolve()));
  const address = server.address();
  state.boundPort = typeof address === "object" && address ? address.port : port;

  return {
    port: state.boundPort,
    host,
    sessions,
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
