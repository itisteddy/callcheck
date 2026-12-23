# Audio fixtures

Place 8 kHz mono μ-law files here (`.ulaw`, `.raw`, `.pcmu`) or 8 kHz mono PCM16 WAV files.

Convert a clip:

```bash
scripts/to-ulaw.sh input.wav packages/caller/fixtures/sample.ulaw
```

The TypeScript loader `loadAudioFixture()` splits audio into 20 ms / 160-byte frames and can mix optional -50 dBFS line noise.
