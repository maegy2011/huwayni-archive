#!/usr/bin/env bash
# Download and unpack the Arabic TinyASR runtime models from HuggingFace (Apache-2.0).
set -euo pipefail
cd "$(dirname "$0")/../native/models"
BASE="https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models"
for f in ar.tzf.gz silero_vad.onnx.gz tinypar.tpar.gz; do
  echo "downloading $f"
  curl -fSL --max-time 180 -o "$f" "$BASE/$f"
  gunzip -f "$f"
done
echo "models ready: $(ls -lh ar.tzf silero_vad.onnx tinypar.tpar)"
