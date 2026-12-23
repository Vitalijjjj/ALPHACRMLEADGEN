#!/bin/sh
# Встановлює сервіс месенджерів як launchd-агент поточного користувача (автостарт, перезапуск). Запускає власник один раз.
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
NODE="$(command -v node)"
[ -f "$DIR/.env" ] || { echo "Спершу: cp .env.example .env і впиши CRM_URL та CHAT_WORKER_SECRET"; exit 1; }
[ -d "$DIR/node_modules" ] || { echo "Спершу: npm ci (у цій теці)"; exit 1; }
mkdir -p "$DIR/data" && chmod 700 "$DIR/data"
PL="$HOME/Library/LaunchAgents/com.alphadigital.crm-messenger.plist"
sed -e "s#__DIR__#$DIR#g" -e "s#__NODE__#$NODE#g" "$DIR/com.alphadigital.crm-messenger.plist" > "$PL"
launchctl bootout "gui/$(id -u)" "$PL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PL"
echo "Готово. Лог: $DIR/data/worker.log (має з'явитись «зв'язок із CRM є»)"
echo "Вимкнути: launchctl bootout gui/$(id -u) $PL"
