#!/bin/sh
# КП end to end in Docker. Nothing goes to the real hosting: a local FTPS container (vsftpd, explicit TLS, tests/docker/ftps)
# takes the place of the Hostinger FTP account limited to public_html/kp and shares its folder with a php:8.3-apache «site» that has the real hostinger/kp/gate.php, kp/index.php and
# api/kp-track.php.
# The CRM side is tests/kpPublish.docker.ts on a local *_test database. The flow:
#   publishKp → FTPS → /kp/<slug>/ → /api/kp-track → CRM /api/kp/track → KpEvent + push.
# Usage: scripts/kp-e2e-docker.sh <site worktree>   (env: DATABASE_URL of a local *_test DB, TEST_DB=1)
# A throwaway certificate, password and config live in a temp folder that is removed at the end, together with both containers.
set -eu
SITE="$1"; CRM="$(cd "$(dirname "$0")/.." && pwd)"
FTP_PORT="${FTP_PORT:-2121}"; WEB_PORT="${WEB_PORT:-8091}"; CRM_PORT="${CRM_PORT:-8093}"; TAG="kp-e2e-$$"
W="$(mktemp -d)"; chmod 755 "$W"
cleanup() { [ -z "${KP_E2E_LOGS:-}" ] || docker logs "$TAG-ftp" 2>&1 | grep -v "FTP command\|FTP response\|OK UPLOAD\|OK RENAME\|FAIL DELETE" | tail -30; docker rm -f "$TAG-ftp" "$TAG-web" >/dev/null 2>&1 || true; rm -rf "$W"; }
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
# self-signed certificate for 127.0.0.1 → the CRM trusts exactly it (KP_FTP_CA), as it trusts Hostinger's via system CAs
mkdir -p "$W/certs"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=127.0.0.1" -addext "subjectAltName=IP:127.0.0.1" -keyout "$W/certs/ftp.key" -out "$W/certs/ftp.crt" 2>/dev/null
chmod 644 "$W/certs/ftp.key"
chmod -R a+rwX "$PUB/kp"
FTP_PASS="$(openssl rand -hex 12)"
docker build -q -t kp-e2e-ftps "$CRM/tests/docker/ftps" >/dev/null
docker run -d --init --name "$TAG-ftp" -p "127.0.0.1:$FTP_PORT:21" -p "127.0.0.1:21100-21110:21100-21110" -e FTP_PASSWORD="$FTP_PASS" -e FTP_UID="$(id -u)" \
  -v "$W/certs:/certs:ro" -v "$PUB/kp:/home/kp" kp-e2e-ftps >/dev/null
docker run -d --name "$TAG-web" -p "127.0.0.1:$WEB_PORT:80" --add-host=host.docker.internal:host-gateway -v "$PUB:/var/www/html" -v "$W/lead-config.php:/var/www/lead-config.php:ro" php:8.3-apache \
  sh -c "a2enmod rewrite headers >/dev/null && sed -i 's/AllowOverride None/AllowOverride All/' /etc/apache2/apache2.conf && apache2-foreground" >/dev/null
for i in $(seq 1 60); do curl -s -o /dev/null "http://127.0.0.1:$WEB_PORT/kp/" && nc -z 127.0.0.1 "$FTP_PORT" 2>/dev/null && break; sleep 1; done
sleep 1
cd "$CRM"
KP_E2E=1 KP_E2E_SITE="http://127.0.0.1:$WEB_PORT" KP_E2E_HOSTING="$W/public_html" KP_E2E_CRM_PORT="$CRM_PORT" \
KP_FTP_HOST=127.0.0.1 KP_FTP_PORT="$FTP_PORT" KP_FTP_USER=kp KP_FTP_PASSWORD="$FTP_PASS" KP_FTP_ROOT=/ KP_FTP_CA="$(base64 < "$W/certs/ftp.crt" | tr -d '\n')" \
  npx -y tsx --tsconfig tsconfig.json --test --test-concurrency=1 tests/kpPublish.docker.ts
