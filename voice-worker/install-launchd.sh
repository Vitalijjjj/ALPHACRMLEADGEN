#!/bin/sh
# Installs the voice worker as a launchd agent of the current user (autostart at login, restart on crash). Run once by the owner.
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node)"
[ -f "$DIR/.env" ] || { echo "Спершу: cp .env.example .env і впиши VOICE_WORKER_SECRET"; exit 1; }
mkdir -p "$DIR/data" && chmod 700 "$DIR/data"
PL="$HOME/Library/LaunchAgents/com.alphadigital.voice-worker.plist"
sed -e "s#__DIR__#$DIR#g" -e "s#__NODE__#$NODE#g" "$DIR/com.alphadigital.voice-worker.plist" > "$PL"
launchctl bootout "gui/$(id -u)" "$PL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PL"
echo "Готово. Перевірка: curl -s http://127.0.0.1:${VOICE_PORT:-3005}/health ; лог: $DIR/data/worker.log"
echo "Вимкнути: launchctl bootout gui/$(id -u) $PL"
