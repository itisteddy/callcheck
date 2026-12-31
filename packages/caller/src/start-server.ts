#!/usr/bin/env node
import { startCallerServer } from "./server.js";

const port = Number(process.env.CALLER_PORT ?? 8090);
const host = process.env.CALLER_HOST ?? "0.0.0.0";

const server = await startCallerServer({
  host,
  port,
  authToken: process.env.CALLER_AUTH_TOKEN,
  streamUrl: process.env.CALLER_STREAM_URL,
  maxCallMs: Number(process.env.MAX_CALL_SECONDS ?? 120) * 1000,
  allowUnauthenticated: process.env.CALLER_ALLOW_UNAUTHENTICATED === "1",
});

console.log(
  JSON.stringify({
    ok: true,
    service: "callcheck-caller",
    host,
    port: server.port,
    streamPath: "/stream",
    twimlPath: "/twiml",
  }),
);
