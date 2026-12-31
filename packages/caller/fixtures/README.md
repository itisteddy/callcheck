# Audio fixtures

Place 8 kHz mono μ-law files here (`.ulaw`, `.raw`, `.pcmu`) or 8 kHz mono PCM16 WAV files.

Convert a clip:

```bash
scripts/to-ulaw.sh input.wav packages/caller/fixtures/sample.ulaw
```

The TypeScript loader `loadAudioFixture()` splits audio into 20 ms / 160-byte frames and can mix optional -50 dBFS line noise.

## Live persona speech

Live and dry-run persona turns are synthesized at runtime (not checked into this folder):

| Engine | License | Notes |
| --- | --- | --- |
| [eSpeak NG](https://github.com/espeak-ng/espeak-ng) | GPL-3.0-or-later | Preferred. CallCheck shells out to the system `espeak-ng` binary and does not redistribute it. Install `espeak-ng` and `sox`. |
| Built-in formant fallback | MIT (this repo) | Used only when eSpeak is missing (CI/unit). Not claimed as production-intelligible. |

Codes such as `REF-1042` are spoken as digit words so telephony STT can recover them.
