#!/bin/sh
# Local check of the site side of the КП (no real hosting): a folder imitating public_html + Docker php:8.3-apache.
# Usage: scripts/kp-php-check.sh <site worktree> <hosting dir with kp/<slug>> <slug>
# Checks: 200 + X-Robots-Tag + Referrer-Policy; no directory listing; meta.json / index.html not served directly; PIN 401 → 303 →
# 200; wrong PIN 401; expired 410; kp-track without Origin 403, foreign Origin 403, ours 204. Leaves nothing running.
set -eu
SITE="$1"; HOST="$2"; SLUG="$3"; PORT="${PORT:-8091}"; NAME="kp-php-check-$$"
PUB="$HOST/public_html"
mkdir -p "$PUB/kp" "$PUB/api" "$PUB/images"
cp "$SITE/hostinger/kp/.htaccess" "$SITE/hostinger/kp/gate.php" "$PUB/kp/"
cp "$SITE/hostinger/api/kp-track.php" "$PUB/api/"
cp "$SITE/public/favicon.svg" "$PUB/"
cp -R "$SITE/public/images/cases" "$PUB/images/" 2>/dev/null || true
cp "$SITE"/public/images/case-*.webp "$PUB/images/" 2>/dev/null || true
# the root / api .htaccess lines from PLANS-NEED-YES.md (only in this imitation)
printf 'RewriteEngine On\nRewriteRule ^api/kp-track$ api/kp-track.php [L]\n' > "$PUB/.htaccess"
printf 'Options -Indexes\n<IfModule mod_authz_core.c>\n  Require all denied\n  <FilesMatch "^(kp-track)(\\.php)?$">\n    Require all granted\n  </FilesMatch>\n</IfModule>\n' > "$PUB/api/.htaccess"
cat > "$HOST/lead-config.php" <<'PHP'
<?php return ['allowed_hosts' => ['localhost', '127.0.0.1'], 'kp_crm_url' => '', 'kp_crm_token' => '', 'data_dir' => '/tmp/lead-data'];
PHP
docker run -d --rm --name "$NAME" -p "127.0.0.1:$PORT:80" -v "$PUB:/var/www/html" -v "$HOST/lead-config.php:/var/www/lead-config.php:ro" php:8.3-apache \
  sh -c "a2enmod rewrite headers >/dev/null && sed -i 's/AllowOverride None/AllowOverride All/' /etc/apache2/apache2.conf && apache2-foreground" >/dev/null
trap '[ -n "${KEEP:-}" ] || docker stop "$NAME" >/dev/null 2>&1 || true' EXIT
B="http://127.0.0.1:$PORT"
for i in $(seq 1 30); do curl -s -o /dev/null "$B/kp/" && break; sleep 1; done
fail=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1 ($3)"; else echo "FAIL $1: want $2, got $3"; fail=1; fi; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
hdr() { curl -s -D - -o /dev/null "$1" | tr -d '\r' | grep -i "^$2:" | head -1 | cut -d' ' -f2-; }
check "КП відкривається" 200 "$(code "$B/kp/$SLUG")"
check "X-Robots-Tag" "noindex, nofollow, noarchive" "$(hdr "$B/kp/$SLUG" X-Robots-Tag)"
check "Referrer-Policy" "no-referrer" "$(hdr "$B/kp/$SLUG" Referrer-Policy)"
check "без перегляду теки /kp/" 403 "$(code "$B/kp/")"
check "meta.json напряму закрито" 403 "$(code "$B/kp/$SLUG/meta.json")"
check "index.html напряму закрито" 403 "$(code "$B/kp/$SLUG/index.html")"
check "невідомий slug" 404 "$(code "$B/kp/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")"
check "немає домену CRM у сторінці" 0 "$(curl -s "$B/kp/$SLUG" | grep -c -i 'alphacrmleadgen\|vercel' || true)"
# kp-track
J1=$(printf '{"k":"%s","ev":"open"}' "$SLUG")
check "kp-track без Origin" 403 "$(code -X POST -H 'Content-Type: application/json' -d "$J1" "$B/api/kp-track")"
check "kp-track чужий Origin" 403 "$(code -X POST -H 'Origin: https://evil.example' -d "$J1" "$B/api/kp-track")"
check "kp-track наш Origin" 204 "$(code -X POST -H "Origin: http://localhost:$PORT" -d "$J1" "$B/api/kp-track")"
check "kp-track невідома КП" 404 "$(code -X POST -H "Origin: http://localhost:$PORT" -d '{"k":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","ev":"open"}' "$B/api/kp-track")"
# PIN 4821 and expiry on a copy of the КП (the original stays as it is)
P="${SLUG}PIN"; E="${SLUG}OLD"
mkdir -p "$PUB/kp/$P" "$PUB/kp/$E"; cp "$PUB/kp/$SLUG/index.html" "$PUB/kp/$P/"; cp "$PUB/kp/$SLUG/index.html" "$PUB/kp/$E/"
HASH=$(docker exec "$NAME" php -r 'echo password_hash("4821", PASSWORD_BCRYPT);')
printf '{"v":1,"expiresAt":"2099-01-01T00:00:00Z","pin":"%s","ck":"testkey"}' "$HASH" > "$PUB/kp/$P/meta.json"
printf '{"v":1,"expiresAt":"2020-01-01T00:00:00Z","pin":null,"ck":"x"}' > "$PUB/kp/$E/meta.json"
check "PIN: без PIN — форма" 401 "$(code "$B/kp/$P")"
check "PIN: невірний" 401 "$(code -X POST -d pin=0000 "$B/kp/$P")"
J=$(mktemp)
check "PIN: вірний → 303" 303 "$(code -c "$J" -X POST -d pin=4821 "$B/kp/$P")"
check "PIN: з cookie → 200" 200 "$(code -b "$J" "$B/kp/$P")"
check "після терміну → 410" 410 "$(code "$B/kp/$E")"
check "410: текст" 1 "$(curl -s "$B/kp/$E" | grep -c 'Пропозиція більше не діє' || true)"
rm -rf "$PUB/kp/$P" "$PUB/kp/$E" "$J"
exit $fail
