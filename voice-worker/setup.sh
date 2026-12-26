#!/bin/sh
# One-time setup by the owner (≈ 1.7 GB download): whisper.cpp + ffmpeg (Homebrew) and the large-v3-turbo model.
# Medium instead (slower Macs): MODEL=medium ./setup.sh
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
MODEL="${MODEL:-large-v3-turbo}"
brew list whisper-cpp >/dev/null 2>&1 || brew install whisper-cpp
brew list ffmpeg >/dev/null 2>&1 || brew install ffmpeg
mkdir -p "$DIR/models"
F="$DIR/models/ggml-$MODEL.bin"
[ -f "$F" ] || curl -L --fail -o "$F" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-$MODEL.bin"
echo "Модель: $F"
echo "Далі: cp .env.example .env, впиши VOICE_WORKER_SECRET, потім npm run bench (оцінка часу) і ./install-launchd.sh"
