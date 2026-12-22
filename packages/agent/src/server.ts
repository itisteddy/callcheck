import {
  NODE_CONFIG_HELPER,
  PYTHON_CONFIG_HELPER,
  allTwimlSnippets,
  generateConversationRelayTwiml,
  MODE_PRESETS,
  parseMode,
} from "@callcheck/fix-kit";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { loadConfig, type AgentConfig } from "./config.js";
import { OutboundGuard } from "./security/outbound-guard.js";
import { validateTwilioSignature } from "./security/twilio-signature.js";
import { parseScenario } from "./llm/mock.js";
import { ConversationSession } from "./session.js";
import { loadScorecardPayload } from "./scorecard-data.js";
import { TelemetryLogger } from "./telemetry/logger.js";
import { publicHttpUrl, publicWsUrl } from "./urls.js";

export interface RunningServer {
  config: AgentConfig;
  server: http.Server;
  telemetry: TelemetryLogger;
  port: number;
  close: () => Promise<void>;
}

function contentType(filePath: string): string {
  if (filePath.endsWith(".html")) return "text/html; charset=utf-8";
  if (filePath.endsWith(".css")) return "text/css; charset=utf-8";
  if (filePath.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (filePath.endsWith(".json")) return "application/json; charset=utf-8";
  if (filePath.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function parseForm(body: string): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [key, value] of new URLSearchParams(body)) {
    params[key] = value;
  }
  return params;
}

function resolveScorecardDir(config: AgentConfig): string {
  const candidates = [
    config.scorecardDir,
    path.resolve(process.cwd(), "apps/scorecard"),
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../apps/scorecard"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, "index.html"))) return candidate;
  }
  return candidates[0]!;
}

export async function startServer(overrides: Partial<AgentConfig> = {}): Promise<RunningServer> {
  const config = loadConfig(overrides);
  const telemetry = new TelemetryLogger(config.logDir);
  telemetry.loadFromDisk();
  const scorecardDir = resolveScorecardDir(config);
  const outboundGuard = new OutboundGuard({
    allowlist: config.outboundAllowlist,
    rateLimit: config.outboundRateLimit,
    windowMs: config.outboundRateWindowMs,
  });

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);

      if (req.method === "GET" && (url.pathname === "/health" || url.pathname === "/healthz")) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            service: "callcheck-line",
            mode: config.mode,
            scenario: config.scenario,
            mockLlm: config.mockLlm,
          }),
        );
        return;
      }

      if ((req.method === "GET" || req.method === "POST") && (url.pathname === "/twiml" || url.pathname === "/voice")) {
        const body = req.method === "POST" ? await readBody(req) : "";
        const form = parseForm(body);
        if (config.validateTwilioSignature && config.twilioAuthToken) {
          const signature = req.headers["x-twilio-signature"];
          const valid = validateTwilioSignature(
            config.twilioAuthToken,
            Array.isArray(signature) ? signature[0] : signature,
            publicHttpUrl(req, config, url.pathname + url.search),
            form,
          );
          if (!valid) {
            res.writeHead(403, { "content-type": "text/plain" });
            res.end("Invalid Twilio signature");
            return;
          }
        }

        const modeParam = url.searchParams.get("mode") ?? form.mode ?? undefined;
        const scenario = parseScenario(
          url.searchParams.get("scenario") ?? form.scenario ?? config.scenario,
        );
        const explicitMenu = modeParam === "menu";
        const mode = explicitMenu || !modeParam ? (explicitMenu ? "adaptive" : config.mode) : parseMode(modeParam, config.mode);
        const twiml = generateConversationRelayTwiml({
          websocketUrl: publicWsUrl(req, config),
          mode,
          parameterMode: explicitMenu || !modeParam ? "menu" : mode,
          actionUrl: publicHttpUrl(req, config, "/connect-action"),
          extraParameters: { scenario },
        });

        res.writeHead(200, { "content-type": "text/xml; charset=utf-8" });
        res.end(twiml);
        return;
      }

      if (req.method === "POST" && url.pathname === "/connect-action") {
        const body = await readBody(req);
        const form = parseForm(body);
        const callSid = form.CallSid ?? "unknown";
        telemetry.record({
          callSid,
          type: "hangup",
          reason: form.SessionStatus ?? form.CallStatus ?? "connect_action",
          sessionStatus: form.SessionStatus,
          sessionDuration: form.SessionDuration,
        });
        res.writeHead(200, { "content-type": "text/xml; charset=utf-8" });
        res.end('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/presets") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ presets: MODE_PRESETS }));
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/calls") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ calls: telemetry.listCalls() }));
        return;
      }

      const callMatch = url.pathname.match(/^\/api\/calls\/([^/]+)$/);
      if (req.method === "GET" && callMatch) {
        const callSid = decodeURIComponent(callMatch[1]!);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ callSid, events: telemetry.readJsonl(callSid) }));
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/scorecard") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(loadScorecardPayload(config.benchmarkPath)));
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/fix-kit") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            twiml: allTwimlSnippets({
              websocketUrl: publicWsUrl(req, config),
              actionUrl: publicHttpUrl(req, config, "/connect-action"),
            }),
            node: NODE_CONFIG_HELPER,
            python: PYTHON_CONFIG_HELPER,
          }),
        );
        return;
      }

      if (req.method === "POST" && url.pathname === "/callback") {
        const body = await readBody(req);
        const form = parseForm(body);
        if (config.validateTwilioSignature && config.twilioAuthToken) {
          const signature = req.headers["x-twilio-signature"];
          const valid = validateTwilioSignature(
            config.twilioAuthToken,
            Array.isArray(signature) ? signature[0] : signature,
            publicHttpUrl(req, config, url.pathname + url.search),
            form,
          );
          if (!valid) {
            res.writeHead(403, { "content-type": "text/plain" });
            res.end("Invalid Twilio signature");
            return;
          }
        }
        const destination = form.To ?? form.to ?? url.searchParams.get("to") ?? "";
        const decision = outboundGuard.check(destination);
        if (!decision.ok) {
          res.writeHead(decision.status, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: decision.error }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, to: destination, queued: false, reason: "dry-run-guard" }));
        return;
      }

      const relative = url.pathname === "/" ? "/index.html" : url.pathname;
      const filePath = path.normalize(path.join(scorecardDir, relative));
      if (filePath.startsWith(scorecardDir) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        res.writeHead(200, { "content-type": contentType(filePath) });
        res.end(fs.readFileSync(filePath));
        return;
      }

      res.writeHead(404, { "content-type": "text/plain" });
      res.end("Not found");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.writeHead(500, { "content-type": "text/plain" });
      res.end(message);
    }
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    if (url.pathname !== "/ws") {
      socket.destroy();
      return;
    }
    if (config.validateTwilioSignature && config.twilioAuthToken) {
      const signature = req.headers["x-twilio-signature"];
      const valid = validateTwilioSignature(
        config.twilioAuthToken,
        Array.isArray(signature) ? signature[0] : signature,
        publicWsUrl(req, config),
      );
      if (!valid) {
        socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
        socket.destroy();
        return;
      }
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  const sockets = new Set<WebSocket>();
  wss.on("connection", (socket: WebSocket) => {
    sockets.add(socket);
    const session = new ConversationSession(socket, { config, telemetry });
    socket.on("message", (data) => {
      void session.handleRaw(String(data)).catch((error: unknown) => {
        const description = error instanceof Error ? error.message : String(error);
        telemetry.record({ callSid: "unknown", type: "error", description });
      });
    });
    socket.on("close", () => {
      sockets.delete(socket);
      session.hangup("websocket_close");
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(config.port, config.host, () => resolve());
  });

  const address = server.address();
  const port = typeof address === "object" && address ? address.port : config.port;

  return {
    config,
    server,
    telemetry,
    port,
    close: async () => {
      for (const socket of sockets) {
        socket.terminate();
      }
      sockets.clear();
      await new Promise<void>((resolve) => {
        wss.close(() => resolve());
      });
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}
