# CallCheck architecture

This note describes the Phase 1 system: the callable ConversationRelay agent, the Fix Kit, telemetry, and the scorecard stub.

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

Patient numbers are starting values for Phase 1. Phase 3 replaces them with measurements from the caller suite.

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

## Out of scope for Phase 1

The synthetic caller, Media Streams engine, Conversation Intelligence scoring, and live benchmark matrix are later phases. The Line is already callable and fully testable offline.
