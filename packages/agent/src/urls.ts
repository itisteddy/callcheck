import type { IncomingMessage } from "node:http";
import type { AgentConfig } from "./config.js";

export function requestHost(req: IncomingMessage): string {
  return req.headers.host ?? `localhost:${process.env.PORT ?? 8080}`;
}

export function publicHttpUrl(req: IncomingMessage, config: AgentConfig, pathname: string): string {
  if (config.publicBaseUrl) {
    return `${config.publicBaseUrl.replace(/\/$/, "")}${pathname}`;
  }
  const proto = (req.headers["x-forwarded-proto"] as string | undefined) ?? "http";
  return `${proto}://${requestHost(req)}${pathname}`;
}

export function publicWsUrl(req: IncomingMessage, config: AgentConfig): string {
  if (config.publicWsUrl) return config.publicWsUrl;
  if (config.publicBaseUrl) {
    const url = new URL(config.publicBaseUrl);
    url.protocol = url.protocol === "http:" ? "ws:" : "wss:";
    url.pathname = "/ws";
    url.search = "";
    return url.toString().replace(/\/$/, "");
  }
  const protoHeader = (req.headers["x-forwarded-proto"] as string | undefined) ?? "http";
  const wsProto = protoHeader === "https" ? "wss" : "ws";
  if (wsProto === "ws" && !config.allowInsecureWs) {
    throw new Error("PUBLIC_WS_URL must be a wss:// URL for live Twilio calls");
  }
  return `${wsProto}://${requestHost(req)}/ws`;
}
