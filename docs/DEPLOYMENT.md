# Deploying CallCheck

This note covers a public CallCheck Line for judging: HTTPS TwiML, `wss://` ConversationRelay, environment variables, and keep-alive checks.

## Requirements

- Node.js 20+ or the included Docker image
- A paid Twilio account (ConversationRelay is unavailable on trial accounts)
- A public host that terminates TLS and proxies WebSockets

The process binds `0.0.0.0:$PORT`. Local disk is ephemeral; copy JSONL traces off-box if you need them after a restart.

## Environment

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port. Render and most hosts inject this. |
| `HOST` | Bind address. Use `0.0.0.0`. |
| `PUBLIC_BASE_URL` | `https://YOUR_HOST` |
| `PUBLIC_WS_URL` | `wss://YOUR_HOST/ws` |
| `CALLCHECK_MODE` | `default`, `turn_detection`, `patient`, or `adaptive` |
| `MOCK_LLM` | `1` for the deterministic local model |
| `LLM_PROVIDER` | `mock`, `openai`, `anthropic`, or `openrouter` |
| `TWILIO_AUTH_TOKEN` | Used when signature validation is on |
| `VALIDATE_TWILIO_SIGNATURE` | `1` in production, unset or `0` for local tunnels |
| `ALLOW_INSECURE_WS` | `0` in production so the TwiML URL must be `wss://` |
| `OUTBOUND_ALLOWLIST` | Comma-separated E.164 numbers allowed to receive callbacks |
| `OUTBOUND_RATE_LIMIT` | Max callback attempts per window (default 8) |
| `TURN_HOLD_MS` | Aggregator wait for an incomplete final (default 900) |

Never commit secrets. Put them in the host's environment panel.

## Twilio wiring

1. Deploy the service and confirm `GET https://YOUR_HOST/healthz` returns `{"ok":true}`.
2. Set the Voice webhook for the CallCheck number to `https://YOUR_HOST/twiml`.
3. Optional mode lock: `https://YOUR_HOST/twiml?mode=adaptive`.
4. Pharmacy scenario: `https://YOUR_HOST/twiml?scenario=pharmacy-refill`.
5. ConversationRelay connects to `PUBLIC_WS_URL`. The connect action posts to `/connect-action`.

Judges can also dial `/twiml` with no mode and press `1`–`4` or say the mode name.

## Render

`render.yaml` builds the Docker image, checks `/healthz`, and expects `PUBLIC_BASE_URL`, `PUBLIC_WS_URL`, and `TWILIO_AUTH_TOKEN` to be set in the dashboard.

```bash
# After the service is live:
curl -fsS https://YOUR_HOST/healthz
```

## Keep-alive through judging

Free web services may sleep after idle periods. Ping health on an interval shorter than the idle timeout:

```bash
curl -fsS https://YOUR_HOST/healthz
```

A scheduled job or uptime monitor is enough. Confirm the dashboard still loads `benchmarks/latest.json` after a restart; rebuild or redeploy if the static scorecard is served from the image.

## Local production-like run

```bash
docker build -t callcheck .
docker run --rm -p 8080:8080 -e PORT=8080 -e MOCK_LLM=1 callcheck
```

Open `http://localhost:8080`. Signature validation stays off unless `VALIDATE_TWILIO_SIGNATURE=1` and `TWILIO_AUTH_TOKEN` are set.

## Live PSTN budget

`pnpm benchmark --max-cost-usd 25` estimates inbound, outbound, ConversationRelay, and Media Streams cost before placing calls, then tracks spend per cell. Dry-run spend is $0. Do not start a live matrix that estimates above the remaining credit. Require `TWILIO_DESTINATION_ALLOWLIST` and `CALLER_AUTH_TOKEN`. Full zero-to-live steps: [LIVE_BENCHMARK.md](./LIVE_BENCHMARK.md).
