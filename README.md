# CallCheck

CallCheck is a voice agent that lets every caller finish, and a harness that proves it.

Judges can dial the **CallCheck Line**, an appointment-rescheduling agent built on Twilio ConversationRelay. The same repository ships the **Fix Kit** (turn-taking presets and a mid-call disfluency detector) and a **Public Scorecard** dashboard. The **CallCheck Caller** places synthetic 8 kHz μ-law test calls, including an offline dry-run.

## The four parts

1. **CallCheck Line** (`packages/agent`) — A working ConversationRelay WebSocket server and TwiML webhook. The agent can reschedule an appointment or refill a prescription. Four named modes are selectable by query param, TwiML `<Parameter>`, spoken menu, or keypad. Incomplete finals are held briefly by the turn aggregator so split turns do not trigger premature replies.
2. **CallCheck Caller** (`packages/caller`) — Outbound Programmable Voice trigger plus a bidirectional Media Streams server that plays intelligible 8 kHz μ-law persona speech (eSpeak NG), takes turns with the agent, and scores live matrices into the scorecard. `pnpm benchmark --dry-run` runs offline with zero Twilio spend; `pnpm benchmark --smoke` is the one-call live gate.
3. **Public Scorecard** (`apps/scorecard`) — Landing page, live call log, JSONL replay, mode inspector, and benchmark rows badged `Simulated` or `Live PSTN`.
4. **Fix Kit** (`packages/fix-kit`) — Typed ConversationRelay presets (`default`, `turn_detection`, `patient`, `adaptive`), a reusable adaptive disfluency detector, config-message helpers, and accessible prompt patterns.

## Modes

| Mode | What it does |
| --- | --- |
| `default` | Standard ConversationRelay turn-taking: silence-based end of turn, high interrupt sensitivity. |
| `turn_detection` | Twilio Turn Detection with published defaults (`turnMinSilence=300`, `eotThreshold=0.8`, `speechTimeout=2000`). |
| `patient` | CallCheck accessibility preset: longer silence, higher end-of-turn confidence, quieter interruptions, ignore backchannels. |
| `adaptive` | Starts at `default` so fluent callers get a crisp reply. Watches partials, finals, and split-turn signals. On disfluent speech it sends a mid-call `config` message that updates `turnDetection`, `turnMinSilence`, `eotThreshold`, `speechTimeout`, `interruptSensitivity`, and `ignoreBackchannel` to Patient. |

Select a mode with `/twiml?mode=adaptive`, or dial `/twiml` and say the mode name / press `1`–`4`.

## Architecture

```
Judge phone ──PSTN──► Twilio number
                         │  POST /twiml
                         ▼
              <Connect><ConversationRelay url="wss://…/ws" …mode />
                         │
                         ▼
              CallCheck Line (Node/TS)
                • ConversationRelay WS protocol
                • LLM adapter (OpenAI / Anthropic / OpenRouter / mock)
                • booking tools (lookup, slots, reschedule)
                • adaptive detector → config switch
                • JSONL telemetry per call
                         │
                         ▼
              Scorecard dashboard (presets, live traces, placeholder table)
```

ConversationRelay handles STT, TTS, and barge-in. CallCheck owns the dialogue, tools, mode switching, and traces.

## Setup

Requirements: Node.js 20+ and pnpm 10.

```bash
pnpm install
cp .env.example .env
```

`MOCK_LLM=1` is the default in `.env.example`. The agent, WebSocket protocol, and tests run with no Twilio or LLM credentials.

### Run locally

```bash
pnpm build
MOCK_LLM=1 pnpm start
```

Open [http://localhost:8080](http://localhost:8080) for the dashboard. Health check: `GET /healthz`. TwiML: `GET /twiml?mode=patient`. Pharmacy: `GET /twiml?scenario=pharmacy-refill`.

Replay a full mock call without a phone:

```bash
pnpm simulate
```

Run the offline 4-mode benchmark (no Twilio spend) and refresh the scorecard:

```bash
pnpm benchmark --dry-run
```

The Analyzer writes `benchmarks/latest.json` for 4 stacks × 8 personas × 2 scenarios. The dashboard badges those rows `Simulated Benchmark` until a live PSTN report replaces them. Live runs always write `mode: "live_pstn"` and accept `--max-cost-usd 25`, destination allowlists, and per-call duration bounds.

### Live Twilio calls

ConversationRelay requires a paid Twilio account (trial accounts cannot use it). Point a Voice webhook at `https://YOUR_HOST/twiml` and set:

```bash
PUBLIC_BASE_URL=https://YOUR_HOST
PUBLIC_WS_URL=wss://YOUR_HOST/ws
MOCK_LLM=1   # or set LLM_PROVIDER and the matching API key
```

Optional: `TWILIO_AUTH_TOKEN` and `VALIDATE_TWILIO_SIGNATURE=1`.

Live benchmark matrix (after credit is available) — see the full runbook in [docs/LIVE_BENCHMARK.md](docs/LIVE_BENCHMARK.md):

```bash
# Install speech deps once: sudo apt-get install -y espeak-ng sox
pnpm benchmark --smoke --max-cost-usd 1 --start-caller
pnpm benchmark --mode patient --persona block-3s --scenario appointment-reschedule
pnpm benchmark --max-cost-usd 25   # full 4×8×2 matrix when budget allows
```

Live calls require `TWILIO_DESTINATION_ALLOWLIST`, `CALLER_AUTH_TOKEN`, and the caller Media Stream URLs. Partial failures are recorded under `failures` and are never labeled simulated.

### LLM providers

| Variable | Purpose |
| --- | --- |
| `MOCK_LLM=1` | Deterministic local rescheduling model |
| `LLM_PROVIDER=openai` | `OPENAI_API_KEY`, optional `LLM_MODEL` |
| `LLM_PROVIDER=anthropic` | `ANTHROPIC_API_KEY` |
| `LLM_PROVIDER=openrouter` | `OPENROUTER_API_KEY` |

## Telemetry

Each call writes `logs/<CallSid>.jsonl`. Events include `setup`, `partial`, `prompt`, `interrupt`, `dtmf`, `config_switch`, `agent_turn`, `tool_call`, `speaker`, and `hangup`, each with ISO timestamps. The dashboard can stream live calls or replay an uploaded JSONL file. Phase 2 scores these traces.

Synthetic demo bookings:

- `REF-1042` — Alex Rivera, Thursday 10:00 AM
- `REF-2088` — Jordan Lee, Friday 2:30 PM

Try moving `REF-1042` to Friday at 2:00 PM.

Pharmacy demo prescriptions:

- `RX-4401` — metformin
- `RX-7720` — albuterol inhaler

Try scheduling `RX-4401` for Friday at 3:00 PM.

## Tests

```bash
pnpm typecheck
pnpm lint
pnpm build
pnpm test
```

Vitest covers TwiML for all four modes, the ConversationRelay setup/prompt/interrupt/DTMF flows, Adaptive disfluency detection and `config` emission, the turn aggregator, held-out detector precision/recall, the rescheduling and pharmacy state machines, JSONL telemetry, μ-law framing and fixture loading, Media Streams turn-taking, Analyzer metrics, the live cost guard, allowlist/auth, live-matrix fakes (missing audio/traces, timeouts, budget exhaustion, disallowed numbers), speech intelligibility, and a dry-run comparison of Default vs Patient on a 3-second block.

Deployment notes: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Live matrix runbook: [docs/LIVE_BENCHMARK.md](docs/LIVE_BENCHMARK.md).

## License

MIT. See [LICENSE](LICENSE).
