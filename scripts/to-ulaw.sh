#!/usr/bin/env bash
# Convert a WAV/AIFF/MP3 clip to 8 kHz mono μ-law for Twilio Media Streams.
# Usage: scripts/to-ulaw.sh input.wav output.ulaw
set -euo pipefail

if [[ $# -lt 2 ]]; then
  echo "Usage: $0 <input-audio> <output.ulaw>" >&2
  exit 1
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "ffmpeg is required to convert audio fixtures." >&2
  exit 1
fi

ffmpeg -y -i "$1" -ac 1 -ar 8000 -f mulaw -acodec pcm_mulaw "$2"
echo "Wrote $2 (8 kHz mono μ-law). Stream as 20 ms / 160-byte frames."
