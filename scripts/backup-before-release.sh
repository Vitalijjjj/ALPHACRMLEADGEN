#!/usr/bin/env bash
# Backup of the CRM database before a release: pg_dump (custom format) → gpg AES-256 with a passphrase the OWNER types →
# ~/Documents/AlphaDigital-AI/crm/backups/crm-<db>-<date>.dump.gpg (+ .sha256). The archive is checked right after (decrypt → pg_restore --list).
#
#   DATABASE_URL='…' scripts/backup-before-release.sh        # the URL comes from the environment, never from the command line
#   (BACKUP_DATABASE_URL > DIRECT_URL > DATABASE_URL; for Neon use the DIRECT one — without «-pooler» in the host)
#
# The URL and the passphrase are never printed, never put on a command line (ps) and never written to disk: the password goes to
# pg_dump through a temporary .pgpass (600, deleted on exit), the passphrase to gpg through a file descriptor.
# Restore (into an EMPTY database, e.g. a Neon branch):
#   gpg -d crm-….dump.gpg | pg_restore --no-owner --no-acl -d "$TARGET_URL"
#   (pg_restore not older than the pg_dump that made it — Homebrew libpq; a newer pg_dump on an older server may print one
#    harmless «SET transaction_timeout» error)
# Needs: pg_dump ≥ the server version (Homebrew libpq or Docker), gpg (brew install gnupg libpq).
set -euo pipefail
umask 077

OUT_DIR="${BACKUP_DIR:-$HOME/Documents/AlphaDigital-AI/crm/backups}"
case "$OUT_DIR" in "$HOME/Desktop"*) echo "Не на Робочий стіл: BACKUP_DIR у ~/Documents/AlphaDigital-AI/…" >&2; exit 1 ;; esac
URL="${BACKUP_DATABASE_URL:-${DIRECT_URL:-${DATABASE_URL:-}}}"
[ -n "$URL" ] || { echo "Немає DATABASE_URL у середовищі (або DIRECT_URL / BACKUP_DATABASE_URL)" >&2; exit 1; }
command -v gpg >/dev/null || { echo "Немає gpg: brew install gnupg" >&2; exit 1; }

# pg_dump: PATH → Homebrew libpq → Docker (postgres:17); the client must not be older than the server
PGBIN=""
for p in "$(command -v pg_dump || true)" /opt/homebrew/opt/libpq/bin/pg_dump /usr/local/opt/libpq/bin/pg_dump; do [ -n "$p" ] && [ -x "$p" ] && { PGBIN="$(dirname "$p")"; break; }; done

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
# URL → parts (python reads it from the environment, not argv); the password goes only into the temporary .pgpass
export _BK_URL="$URL" _BK_TMP="$TMP"
PARTS="$(python3 - <<'PY'
import os, shlex, sys, urllib.parse as u
p = u.urlsplit(os.environ["_BK_URL"])
if p.scheme not in ("postgres", "postgresql") or not p.hostname:
    sys.exit("DATABASE_URL: очікується адреса postgres:// з користувачем, хостом і базою")
q = dict(u.parse_qsl(p.query))
db = (p.path or "/").lstrip("/") or "postgres"
user = u.unquote(p.username or "")
vals = {"H": p.hostname, "P": str(p.port or 5432), "U": user, "D": db, "S": q.get("sslmode", "")}
esc = lambda s: s.replace("\\", "\\\\").replace(":", "\\:")
fd = os.open(os.path.join(os.environ["_BK_TMP"], "pgpass"), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, "w") as f:
    f.write(f"{esc(p.hostname)}:{p.port or 5432}:{esc(db)}:{esc(user)}:{esc(u.unquote(p.password or ''))}\n")
print("\n".join(f"BK_{k}={shlex.quote(v)}" for k, v in vals.items()))
PY
)" || exit 1
unset _BK_URL
eval "$PARTS"
[ -n "${BK_H:-}" ] || { echo "Не вдалося прочитати DATABASE_URL (очікується адреса postgres:// з користувачем, хостом і базою)" >&2; exit 1; }
chmod 600 "$TMP/pgpass"
case "$BK_H" in *-pooler.*) echo "Увага: це pooled-адреса Neon (-pooler). Для pg_dump потрібна DIRECT_URL — зупиняюсь." >&2; exit 1 ;; esac
LOCAL=0; case "$BK_H" in localhost|127.*|::1) LOCAL=1 ;; esac
SSL="${BK_S:-$([ "$LOCAL" = 1 ] && echo prefer || echo require)}"

echo "База: «${BK_D}» на ${BK_H}$([ "$LOCAL" = 1 ] && echo ' (локальна)')"
mkdir -p "$OUT_DIR"; chmod 700 "$OUT_DIR"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="${OUT_DIR}/crm-${BK_D}-${STAMP}.dump.gpg"

# the passphrase: typed by the owner twice (from the terminal; a pipe works too, for an automated check)
read_secret() { local v; if [ -t 0 ]; then IFS= read -rs -p "$1" v; echo >&2; else IFS= read -r v; fi; printf '%s' "$v"; }
PASS="$(read_secret 'Пароль для шифрування (мін. 12 символів): ')"
PASS2="$(read_secret 'Ще раз: ')"
[ "$PASS" = "$PASS2" ] || { echo "Паролі не збігаються" >&2; exit 1; }
[ "${#PASS}" -ge 12 ] || { echo "Пароль коротший за 12 символів" >&2; exit 1; }
unset PASS2

dump() {
  if [ -n "$PGBIN" ]; then
    PGPASSFILE="$TMP/pgpass" PGSSLMODE="$SSL" PGCONNECT_TIMEOUT=15 "$PGBIN/pg_dump" -h "$BK_H" -p "$BK_P" -U "$BK_U" -d "$BK_D" -Fc --no-owner --no-acl -Z 6
  elif command -v docker >/dev/null; then
    local h="$BK_H"; [ "$LOCAL" = 1 ] && h=host.docker.internal
    docker run --rm -i -v "$TMP/pgpass:/pgpass:ro" -e PGPASSFILE=/pgpass -e PGSSLMODE="$SSL" postgres:17-alpine \
      sh -c "cp /pgpass /tmp/p && chmod 600 /tmp/p && PGPASSFILE=/tmp/p pg_dump -h '$h' -p '$BK_P' -U '$BK_U' -d '$BK_D' -Fc --no-owner --no-acl -Z 6"
  else echo "Немає pg_dump: brew install libpq (або Docker)" >&2; return 1; fi
}

echo "Знімаю дамп і шифрую…"
T0=$(date +%s)
dump | gpg --batch --yes --quiet --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 --s2k-count 65011712 \
  --pinentry-mode loopback --passphrase-fd 3 -o "$OUT" 3< <(printf '%s' "$PASS")
[ -s "$OUT" ] || { echo "Порожній файл — дамп не вдався" >&2; rm -f "$OUT"; exit 1; }

# check: decrypt to a pipe (nothing unencrypted on disk) → pg_restore --list must read the whole archive
echo "Перевіряю архів (розшифрування → pg_restore --list)…"
LISTER="${PGBIN:+$PGBIN/pg_restore}"
if [ -n "$LISTER" ]; then
  TABLES=$(gpg --batch --quiet --decrypt --pinentry-mode loopback --passphrase-fd 3 "$OUT" 3< <(printf '%s' "$PASS") | "$LISTER" --list | grep -c " TABLE DATA " || true)
else
  TABLES=$(gpg --batch --quiet --decrypt --pinentry-mode loopback --passphrase-fd 3 "$OUT" 3< <(printf '%s' "$PASS") | docker run --rm -i postgres:17-alpine pg_restore --list | grep -c " TABLE DATA " || true)
fi
unset PASS
[ "${TABLES:-0}" -gt 0 ] || { echo "Архів не читається або в ньому немає таблиць — бекап НЕ готовий" >&2; exit 1; }
( cd "$OUT_DIR" && shasum -a 256 "$(basename "$OUT")" > "$(basename "$OUT").sha256" )
chmod 600 "$OUT" "$OUT.sha256"
echo "Готово за $(( $(date +%s) - T0 )) с: $OUT ($(du -h "$OUT" | cut -f1 | tr -d ' '), таблиць з даними: $TABLES)"
echo "Пароль ніде не збережено — без нього бекап не відновити."
