#!/bin/sh
# КП end to end in Docker. Nothing goes to the real hosting: a local SFTP container takes the place of
# Hostinger (linuxserver/openssh-server) and shares its folder with a php:8.3-apache «site» that has the real hostinger/kp/gate.php, kp/index.php and
# api/kp-track.php.
# The CRM side is tests/kpPublish.docker.ts on a local *_test database. The flow:
#   publishKp → SFTP → /kp/<slug>/ → /api/kp-track → CRM /api/kp/track → KpEvent + push.
# Usage: scripts/kp-e2e-docker.sh <site worktree>   (env: DATABASE_URL of a local *_test DB, TEST_DB=1)
# A throwaway key pair, password and config live in a temp folder that is removed at the end, together with both containers.
set -eu
SITE="$1"; CRM="$(cd "$(dirname "$0")/.." && pwd)"
SFTP_PORT="${SFTP_PORT:-2223}"; WEB_PORT="${WEB_PORT:-8091}"; CRM_PORT="${CRM_PORT:-8093}"; TAG="kp-e2e-$$"
W="$(mktemp -d)"; chmod 755 "$W"
cleanup() { docker rm -f "$TAG-sftp" "$TAG-web" >/dev/null 2>&1 || true; rm -rf "$W"; }
trap cleanup EXIT
PUB="$W/public_html"; mkdir -p "$PUB/kp" "$PUB/api" "$W/data"
cp "$SITE/hostinger/kp/gate.php" "$SITE/hostinger/kp/index.php" "$PUB/kp/"
cp "$SITE/hostinger/api/kp-track.php" "$PUB/api/"
# the two .htaccess lines of plan П-16 (only in this imitation; the site's own files are not changed)
printf 'RewriteEngine On\nRewriteRule ^api/kp-track$ api/kp-track.php [L]\n' > "$PUB/.htaccess"
printf 'Options -Indexes\n<IfModule mod_authz_core.c>\n  Require all denied\n  <FilesMatch "^(kp-track)(\\.php)?$">\n    Require all granted\n  </FilesMatch>\n</IfModule>\n' > "$PUB/api/.htaccess"
cat > "$W/lead-config.php" <<PHP
<?php return ['allowed_hosts' => ['localhost', '127.0.0.1'], 'kp_crm_url' => 'http://host.docker.internal:$CRM_PORT/api/kp/track', 'kp_crm_token' => 'e2e-kp-track-secret', 'data_dir' => '/tmp/lead-data'];
PHP
ssh-keygen -q -t ed25519 -N '' -f "$W/id" >/dev/null
chmod -R a+rwX "$PUB/kp"
# SFTP user «kp» (key only); its home is /config, the КП folder is mounted there as ./kp (= public_html/kp, as on the hosting)
docker run -d --name "$TAG-sftp" -p "127.0.0.1:$SFTP_PORT:2222" -e PUID="$(id -u)" -e PGID="$(id -g)" -e USER_NAME=kp -e PASSWORD_ACCESS=false \
  -e PUBLIC_KEY="$(cat "$W/id.pub")" -v "$PUB/kp:/config/kp" lscr.io/linuxserver/openssh-server:latest >/dev/null
docker run -d --name "$TAG-web" -p "127.0.0.1:$WEB_PORT:80" --add-host=host.docker.internal:host-gateway -v "$PUB:/var/www/html" -v "$W/lead-config.php:/var/www/lead-config.php:ro" php:8.3-apache \
  sh -c "a2enmod rewrite headers >/dev/null && sed -i 's/AllowOverride None/AllowOverride All/' /etc/apache2/apache2.conf && apache2-foreground" >/dev/null
for i in $(seq 1 90); do curl -s -o /dev/null "http://127.0.0.1:$WEB_PORT/kp/" && ssh-keyscan -T 2 -t ed25519 -p "$SFTP_PORT" 127.0.0.1 2>/dev/null | grep -q ed25519 && break; sleep 1; done
# pin the host key like production (KP_SFTP_HOSTKEY = SHA256:… of the server key)
HK="$(ssh-keyscan -t ed25519 -p "$SFTP_PORT" 127.0.0.1 2>/dev/null | ssh-keygen -lf - | awk '{print $2}')"
cd "$CRM"
KP_E2E=1 KP_E2E_SITE="http://127.0.0.1:$WEB_PORT" KP_E2E_HOSTING="$W/public_html" KP_E2E_CRM_PORT="$CRM_PORT" \
KP_SFTP_HOST=127.0.0.1 KP_SFTP_PORT="$SFTP_PORT" KP_SFTP_USER=kp KP_SFTP_KEY="$(base64 < "$W/id" | tr -d '\n')" KP_SFTP_ROOT=kp KP_SFTP_HOSTKEY="$HK" \
  npx -y tsx --tsconfig tsconfig.json --test --test-concurrency=1 tests/kpPublish.docker.ts
