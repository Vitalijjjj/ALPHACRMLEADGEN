#!/bin/sh
# Local dev of feature/voice-kp-chats («Розмови», «Чат», КП) on http://localhost:3002 —
# ONLY against the local Docker DB from this worktree's .env.local (crm_chat_test). Nothing is sent anywhere:
# .env.local has no Telegram / production tokens. Ctrl+C stops everything this script started.
#   scripts/dev-voice-kp.sh            CRM + voice-worker (if whisper is installed)
#   NO_VOICE=1 scripts/dev-voice-kp.sh only the CRM
set -eu
cd "$(dirname "$0")/.."
[ -f .env.local ] || { echo "Немає .env.local у цьому worktree — тестове середовище не налаштоване."; exit 1; }
val() { grep "^$1=" .env.local | head -1 | cut -d= -f2- | tr -d '"'"'"; }
DATABASE_URL=$(val DATABASE_URL)
case "$DATABASE_URL" in
  *@localhost:*|*@127.0.0.1:*) ;;
  *) echo "DATABASE_URL у .env.local не локальна — зупиняюсь (тестове середовище не налаштоване)."; exit 1 ;;
esac
export DATABASE_URL DIRECT_URL="$DATABASE_URL"
# Локально КП можна перевіряти (у локальну теку, KP_LOCAL_DIR); на проді вимикач KP_PUBLISH_ENABLED не задано — окремий етап
export KP_PUBLISH_ENABLED="${KP_PUBLISH_ENABLED:-1}"
docker start crm-postgres >/dev/null 2>&1 || { echo "Не вдалося запустити Docker-контейнер crm-postgres (Docker Desktop увімкнено?)"; exit 1; }
for i in 1 2 3 4 5 6 7 8 9 10; do docker exec crm-postgres pg_isready -q && break; sleep 1; done
DB=$(printf '%s' "$DATABASE_URL" | sed -E 's#^[^/]*//[^/]*/([^?]+).*#\1#')
docker exec crm-postgres sh -c "psql -U \"\$POSTGRES_USER\" -tAc \"select 1 from pg_database where datname='$DB'\"" | grep -q 1 \
  || docker exec crm-postgres sh -c "psql -U \"\$POSTGRES_USER\" -c 'CREATE DATABASE \"$DB\"'" >/dev/null
# schema only into an EMPTY database: on an existing one `db push` would drop the lazy tables (not in schema.prisma)
HAS_LEAD=$(docker exec crm-postgres sh -c "psql -U \"\$POSTGRES_USER\" -d \"$DB\" -tAc \"select to_regclass('public.\\\"Lead\\\"') is not null\"")
[ "$HAS_LEAD" = "t" ] || npx prisma db push --skip-generate >/dev/null
node scripts/dev-voice-kp-seed.mjs
lsof -nP -iTCP:3002 -sTCP:LISTEN >/dev/null 2>&1 && { echo "Порт 3002 зайнятий — зупини попередній запуск."; exit 1; }
PIDS=""
cleanup() { [ -n "$PIDS" ] && kill $PIDS 2>/dev/null || true; }
trap cleanup EXIT INT TERM
if [ -z "${NO_VOICE:-}" ] && command -v whisper-cli >/dev/null 2>&1 && [ -f voice-worker/.env ]; then
  (cd voice-worker && exec node --env-file-if-exists=.env worker.mjs) & PIDS="$PIDS $!"
  echo "voice-worker: http://127.0.0.1:3005"
else
  echo "voice-worker не запущено (немає whisper-cli або voice-worker/.env) — запис дійде, але транскрипту не буде."
fi
echo "CRM: http://localhost:3002 — вхід: ADMIN_EMAIL / ADMIN_PASSWORD з .env.local цього worktree"
NEXTAUTH_URL=http://localhost:3002 AUTH_URL=http://localhost:3002 npx next dev -H localhost -p 3002
