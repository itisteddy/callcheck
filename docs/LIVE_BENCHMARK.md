# Live PSTN benchmark runbook (zero → live)

This is the exact path from a cold checkout to scored live calls. Offline work in this repository is complete: do **not** place real calls, deploy, or spend Twilio credit until you intentionally start Step 6.

## What already works offline

| Piece | Command / location |
| --- | --- |
| Dry-run matrix (simulated badge) | `pnpm benchmark --dry-run` |
| Live matrix logic + fakes | `packages/caller/src/live-*.ts`, `pnpm test` |
| Intelligible speech | eSpeak NG via `packages/caller/src/speech.ts` (GPL-3.0-or-later; system binary, not vendored) |
| Turn-taking Media Streams | `packages/caller/src/live-session.ts` + `server.ts` |
| Budget / allowlist / auth | `--max-cost-usd`, `TWILIO_DESTINATION_ALLOWLIST`, `CALLER_AUTH_TOKEN` |
| Scorecard badges | `Simulated Benchmark` vs `Live PSTN Benchmark` (never mixed) |

## Dependencies for live audio

```bash
# Debian/Ubuntu
sudo apt-get install -y espeak-ng sox
```

- **eSpeak NG** — GPL-3.0-or-later — https://github.com/espeak-ng/espeak-ng  
- **sox** — resample espeak WAV → 8 kHz mono for μ-law framing  

Optional ASR check in tests: install `vosk` and set `VOSK_MODEL_PATH` to an English model directory.

## Environment (no secrets in git)

Copy `.env.example` → `.env`. For live runs you need:

| Variable | Purpose |
| --- | --- |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` | REST API |
| `TWILIO_CALLER_NUMBER` | From (caller) |
| `TWILIO_LINE_NUMBER` | To (CallCheck Line) — must be allowlisted |
| `TWILIO_DESTINATION_ALLOWLIST` | Comma-separated E.164 allowlist (required; empty refuses all live calls) |
| `CALLER_TWIML_URL` | `https://CALLER_HOST/twiml` |
| `CALLER_STREAM_URL` | `wss://CALLER_HOST/stream` |
| `CALLER_AUTH_TOKEN` | Shared secret on `/twiml` and `/stream` |
| `CALLCHECK_LOG_DIR` | Agent JSONL directory (must be readable by the benchmark process) |
| `PUBLIC_BASE_URL` / `PUBLIC_WS_URL` | CallCheck Line public URLs |
| `MAX_COST_USD` | Hard cap (default 25) |
| `MAX_CALL_SECONDS` | Per-call bound (default 120) |
| `MAX_RETRIES` | Retries after failed/busy/no-answer (default 1) |

## Step-by-step

### 1. Install and verify offline

```bash
pnpm install
pnpm typecheck && pnpm lint && pnpm build && pnpm test
pnpm benchmark --dry-run
```

Confirm the scorecard badge reads **Simulated Benchmark**.

### 2. Deploy / tunnel the CallCheck Line (judge-facing)

Keep the existing Line (`pnpm start` / Render). Point the Twilio Voice webhook for the Line number at `https://LINE_HOST/twiml`. Judges continue to dial that number unchanged.

### 3. Expose the CallCheck Caller

Run the caller server (Media Streams + secured TwiML):

```bash
export CALLER_AUTH_TOKEN="generate-a-long-random-token"
export CALLER_STREAM_URL="wss://CALLER_HOST/stream"
pnpm --filter @callcheck/caller exec tsx src/cli.ts --help
# Or start the server from a small wrapper / process manager:
# CALLER_START_SERVER=1 with the live benchmark, or import startCallerServer()
```

`GET/POST /twiml?persona=…&scenario=…&mode=…&token=…` returns bidirectional `<Stream>` TwiML.  
`/stream` runs turn-taking persona audio. `/health` stays open; all other endpoints require the token when `CALLER_AUTH_TOKEN` is set.

### 4. Allowlist and budget

```bash
export TWILIO_DESTINATION_ALLOWLIST="+1XXXXXXXXXX"   # Line number only
export MAX_COST_USD=25
```

Full matrix estimate (4×8×2 = 64 calls ≈ 128 min): check the printed cost estimate before proceeding. Prefer subsets when the estimate exceeds remaining credit. If you start an oversized matrix anyway, CallCheck places only what fits under `--max-cost-usd` and records the rest as `budget_exhausted`.

### 5. Smoke test (one live cell)

Still no matrix — one call only:

```bash
pnpm benchmark --smoke --max-cost-usd 1 --max-call-seconds 90 --start-caller
```

Requires the env vars above. Expect `benchmarks/latest.json` with `"mode": "live_pstn"` and the scorecard badge **Live PSTN Benchmark**. If the agent JSONL is missing, the report records `failures[].status = "missing_trace"` instead of inventing scores.

### 6. Full or partial matrix

```bash
# Full matrix (only if estimate ≤ remaining budget)
pnpm benchmark --max-cost-usd 25 --start-caller

# Subset examples
pnpm benchmark --mode patient,adaptive --persona fluent,block-3s --scenario appointment-reschedule
pnpm benchmark --mode default --persona repetitions --scenario pharmacy-refill --smoke
```

Failures, timeouts, missing audio, disallowed numbers, and budget exhaustion are appended under `failures` and never labeled `simulated`.

## Still requires a real Twilio call

Everything below cannot be validated offline:

1. **PSTN audio path** — ConversationRelay STT against eSpeak μ-law on a real bridge  
2. **Dual-webhook timing** — outbound Call `Url` (caller Stream) + inbound Line ConversationRelay  
3. **TLS / WSS** — public `wss://` Media Streams and ConversationRelay URLs  
4. **Twilio signature validation** — `VALIDATE_TWILIO_SIGNATURE=1` on Line (and optional caller checks)  
5. **Live cost actuals** — meter vs the conservative estimate in `packages/caller/src/cost.ts`  
6. **Conversation Intelligence / dual-channel recording** (optional later) — not required for the scored matrix  

## Safety invariants

- `--dry-run` always writes `mode: "simulated"`.  
- Live runs always write `mode: "live_pstn"`.  
- No live call is placed without an allowlisted destination.  
- Spend is checked before the matrix and before each cell.  
- Per-call duration is capped; timed-out calls are hung up.  
- Public caller `/twiml` and `/stream` require `CALLER_AUTH_TOKEN` when configured.  
- Repository stays free of secrets and personal data.
