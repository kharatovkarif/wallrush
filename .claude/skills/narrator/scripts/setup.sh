#!/usr/bin/env bash
# Kokoro TTS: code from PyPI, model files from GitHub releases. Idempotent.
set -e
D="$HOME/.cache/kokoro"
mkdir -p "$D"
[ -x "$D/venv/bin/python" ] || python3 -m venv "$D/venv"
"$D/venv/bin/pip" install -q kokoro-onnx soundfile
R=https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0
[ -s "$D/kokoro-v1.0.onnx" ] || curl -sL --max-time 600 -o "$D/kokoro-v1.0.onnx" "$R/kokoro-v1.0.onnx"
[ -s "$D/voices-v1.0.bin" ] || curl -sL --max-time 300 -o "$D/voices-v1.0.bin" "$R/voices-v1.0.bin"
echo "kokoro ready in $D"
