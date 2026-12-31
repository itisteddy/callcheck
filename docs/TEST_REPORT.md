# Live benchmark path — test report

Date: 2026-12-31  
Branch: `cursor/live-benchmark-path-8fa9`  
Scope: offline completion of the live PSTN benchmark path (no real Twilio calls, no deploy, no paid APIs).

## Commands

```bash
pnpm typecheck   # pass
pnpm lint        # pass
pnpm build       # pass
pnpm test        # 14 files, 68 tests pass
```

## Coverage added

| Area | Result |
| --- | --- |
| Destination allowlist + caller auth token | pass |
| Budget tracker / mid-matrix `budget_exhausted` | pass |
| Matrix expansion (4×8×2, smoke, subsets) | pass |
| Secured `/twiml` | pass |
| Media Streams turn-taking (both scenarios) | pass |
| Live matrix happy path → `mode: live_pstn` | pass |
| Disallowed number, missing trace, Twilio failure | pass |
| eSpeak NG speech frames | pass |
| Vosk keyword ASR on synthesized speech (when model present) | pass |
| Existing dry-run Default vs Patient block-3s | pass |

## Observations verified on main

- Live CLI placed one outbound call and exited without a matrix/report.
- Caller server only served `/health` and dumped the reschedule script without turn-taking; inbound audio was discarded.
- `renderTurnFrames` emitted tones, not speech.

## Still requires a real Twilio call

Listed in [LIVE_BENCHMARK.md](./LIVE_BENCHMARK.md): PSTN bridge STT, dual-webhook timing, public WSS/TLS, signature validation, and metered cost vs estimate.

## Scorecard

Checked at desktop (1280×800) and mobile (390×844) against the running Line:

- Badge: **Simulated Benchmark**
- Note clarifies dry-run must not be treated as live
- Headline table, patience curve, and detail rows render; mobile uses the existing scrollable table wrap

Artifacts: `/opt/cursor/artifacts/scorecard-desktop.png`, `/opt/cursor/artifacts/scorecard-mobile.png`
