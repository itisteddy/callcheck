# CallCheck architecture

This note describes the callable ConversationRelay agent, the Fix Kit, the Phase 2 caller and analyzer, telemetry, and the scorecard.

## Call path

1. Twilio requests `POST /twiml` (or `GET /twiml?mode=…`).
2. CallCheck returns `<Connect><ConversationRelay>` with the selected mode's turn-taking attributes, `partialPrompts`, `includeInPrompt="turn-state"`, `dtmfDetection`, and `events="speaker-events tokens-played config-updated"`.
3. The mode is also passed as `<Parameter name="mode">` and echoed on the WebSocket `setup` message.
4. ConversationRelay opens `wss://…/ws`. The agent greets the caller and runs the reschedule flow.
5. When the socket closes or Twilio posts `/connect-action`, the call trace is finalized with a `hangup` event.

## Modes and Adaptive switching

`packages/fix-kit` owns the preset table.

- `default` and `adaptive` start with Twilio's default turn-taking (`turnDetection=false`).
- `turn_detection` enables Twilio's model with published default tuning.
- `patient` raises `turnMinSilence`, `eotThreshold`, and `speechTimeout`, lowers `interruptSensitivity`, and sets `ignoreBackchannel=true`.

In `adaptive` mode the agent feeds every partial, final prompt, and client-speaking event to `DisfluencyDetector`. The detector scores repetitions, prolongations, fillers, held partials, and split turns. When the score crosses the threshold, the agent sends:

```json
{
  "type": "config",
  "session": {
    "turnDetection": true,
    "turnMinSilence": 1200,
    "eotThreshold": 0.85,
    "speechTimeout": 5000,
    "interruptSensitivity": "low",
    "ignoreBackchannel": true
  }
}
```

Twilio applies turn-taking updates at the end of the caller's current turn. The agent logs a `config_switch` event with the detector score and signals.

Patient numbers remain the measured starting preset. The Phase 3 caller suite scores them across appointment rescheduling and pharmacy refill.

## Dialogue and tools

The mock LLM (`MOCK_LLM=1`) drives a deterministic state machine:

`identify → confirm_identity → choose_slot → confirm_booking → done`

Live providers receive the accessible system prompt from the Fix Kit and the same tools:

- `lookup_appointment`
- `list_available_slots`
- `reschedule_appointment`

Bookings are in-memory synthetic records. Keypad digits can supply a four-digit reference.

## Telemetry schema

Each JSONL line is one event:

```json
{
  "ts": "2026-12-22T00:00:00.000Z",
  "tsMs": 1766361600000,
  "callSid": "CA…",
  "sessionId": "VX…",
  "type": "prompt",
  "mode": "adaptive",
  "text": "REF-1042",
  "last": true
}
```

Phase 2 reads these traces to compute turn-split rate, barge-in, task success, and latency.

## Scorecard stub

`GET /api/scorecard` returns one placeholder row per stack with the Phase 3 metric fields (`taskSuccess`, `turnSplitRate`, `prematureBargeInRate`, `responseLatencyMs`, and the rest) set to `null` and `status: "placeholder"`.

## CallCheck Caller

`packages/caller` places outbound Programmable Voice calls and hosts a bidirectional Media Streams WebSocket. Persona audio is 8 kHz μ-law in 20 ms frames synthesized with **eSpeak NG** (GPL-3.0-or-later, system binary). Personas cover a fluent baseline, repetitions, prolongations, slow speech, and 2/3/4/5 second blocks inside multi-turn reschedule and pharmacy scripts. The live session waits for agent speech, plays the next turn, and re-speaks on short correction/reprompt replies.

`--dry-run` does not call Twilio. It renders PCMU frames (fast fallback synthesizer), models ConversationRelay end-of-turn behavior for the active mode, and drives the real CallCheck Line over its WebSocket. Adaptive hold time follows the Line's mid-call `config` switch.

Live runs (`pnpm benchmark`, `--smoke`, or mode/persona/scenario filters) enforce destination allowlists, `CALLER_AUTH_TOKEN` on public caller endpoints, hard `--max-cost-usd` checks before and during the matrix, and per-call duration/retry bounds. Traces are correlated with the analyzer and published as `mode: "live_pstn"` only.

## Analyzer

`packages/analyzer` scores labeled turns plus agent JSONL for premature barge-in, split turns, early hang-up, turn completion, task success, slot accuracy, latency, and the 2–5 s patience curve. Rates include Wilson 95% intervals. Reports set `mode` to `simulated` or `live_pstn`.

## Phase 3 additions

- Turn aggregator in the Fix Kit, wired into the Line so incomplete finals wait for a continuation.
- Held-out detector precision and recall, written into `benchmarks/latest.json`.
- Pharmacy refill scenario with mock backend verification.
- μ-law fixture loader, optional -50 dBFS line noise, and `--max-cost-usd`.
- Scorecard headline table, visual patience curve, and JSONL timeline inspector.
- `/healthz`, optional Twilio signature validation, and outbound callback allowlist/rate limits.

## Live path status

The live matrix runner, turn-taking Media Streams server, speech synthesis, budget/allowlist/auth gates, and offline fakes are in-tree. The dry-run suite remains the zero-spend gate. Placing real PSTN calls still requires Twilio credit, public WSS URLs, and the steps in [docs/LIVE_BENCHMARK.md](docs/LIVE_BENCHMARK.md).
