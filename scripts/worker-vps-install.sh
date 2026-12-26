#!/usr/bin/env bash
# Install the CRM workers on a VPS (Ubuntu 22.04 / 24.04 or Debian 12) as systemd services — see docs/worker-vps.md.
#   messenger-kit/worker → crm-messenger.service (user crm-messenger, data /var/lib/crm-messenger, mode 700)
#   voice-worker         → crm-voice.service     (user crm-voice,     data /var/lib/crm-voice,     mode 700)
# + automatic SECURITY updates (unattended-upgrades). One instance each: systemd + flock + the workers' own pid file.
#
# Run from a checkout of the CRM repository ON THE VPS, as root:
#   sudo scripts/worker-vps-install.sh --messenger            # only the messenger worker (recommended first)
#   sudo scripts/worker-vps-install.sh --messenger --voice    # both (voice needs ~2 GB disk and a strong CPU)
#   scripts/worker-vps-install.sh --dry-run --messenger --voice   # print every step, change nothing (works anywhere)
# Options: --model large-v3-turbo|medium|small (voice, default large-v3-turbo), --ufw (firewall: deny incoming except SSH).
# Secrets are NEVER passed on the command line: the script creates /etc/crm-*.env (root, 600) with empty values; fill them in.
# The services are installed ENABLED BUT NOT STARTED: start them yourself after filling the env files.
set -euo pipefail

DRY=0; MESSENGER=0; VOICE=0; UFW=0; MODEL="large-v3-turbo"
WHISPER_TAG="v1.9.6"   # pinned whisper.cpp release (the same as Homebrew on the Mac, 26.12.2026)
NODE_MAJOR=22
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY=1 ;;
    --messenger) MESSENGER=1 ;;
    --voice) VOICE=1 ;;
    --ufw) UFW=1 ;;
    --model) shift; MODEL="${1:-}" ;;
    -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
    *) echo "Невідомий параметр: $1 (див. --help)" >&2; exit 2 ;;
  esac
  shift
done
[ "$MESSENGER" = 1 ] || [ "$VOICE" = 1 ] || { echo "Вкажіть --messenger та/або --voice (див. --help)" >&2; exit 2; }
case "$MODEL" in large-v3-turbo|medium|small) ;; *) echo "--model: large-v3-turbo | medium | small" >&2; exit 2 ;; esac

REPO="$(cd "$(dirname "$0")/.." && pwd)"
say() { printf '\n== %s\n' "$*"; }
run() { if [ "$DRY" = 1 ]; then printf '  $ %s\n' "$*"; else "$@"; fi; }
# write a file (content from stdin) with owner and mode
put() { local path="$1" owner="$2" mode="$3" tmp; tmp="$(mktemp)"; cat >"$tmp";
  if [ "$DRY" = 1 ]; then printf '  > %s (%s, %s)\n' "$path" "$owner" "$mode"; sed 's/^/      /' "$tmp"; rm -f "$tmp"; return; fi
  install -o "${owner%%:*}" -g "${owner##*:}" -m "$mode" "$tmp" "$path"; rm -f "$tmp"; }

if [ "$DRY" = 0 ]; then
  [ "$(id -u)" = 0 ] || { echo "Запускайте через sudo (або --dry-run, щоб лише подивитися кроки)" >&2; exit 1; }
  . /etc/os-release
  case "${ID:-}" in ubuntu|debian) ;; *) echo "Підтримуються Ubuntu / Debian (тут: ${ID:-невідомо})" >&2; exit 1 ;; esac
fi
[ -f "$REPO/messenger-kit/worker/worker.mjs" ] && [ -f "$REPO/voice-worker/worker.mjs" ] || { echo "Запускайте з копії репозиторію CRM (немає messenger-kit/worker або voice-worker)" >&2; exit 1; }

say "1. Пакети і автоматичні оновлення безпеки"
run apt-get update
run env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ca-certificates curl gnupg rsync util-linux unattended-upgrades apt-listchanges
# security updates every day; no automatic reboot (a reboot drops the messenger sessions for a minute — do it yourself)
put /etc/apt/apt.conf.d/20auto-upgrades root:root 644 <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF
put /etc/apt/apt.conf.d/52crm-unattended root:root 644 <<'EOF'
// CRM workers: only security updates are installed automatically (the distro's default origins are security-only too)
Unattended-Upgrade::Automatic-Reboot "false";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
EOF
run systemctl enable --now unattended-upgrades

say "2. Node.js ${NODE_MAJOR} (офіційний репозиторій NodeSource, підписаний ключ)"
if [ "$DRY" = 1 ] || ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  run install -d -m 0755 /etc/apt/keyrings
  run sh -c "curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg"
  put /etc/apt/sources.list.d/nodesource.list root:root 644 <<EOF
deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_${NODE_MAJOR}.x nodistro main
EOF
  run apt-get update
  run env DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs
fi

# a system user without a shell or a home login; its data folder is 700
mkuser() { local u="$1" home="$2";
  if [ "$DRY" = 0 ] && id "$u" >/dev/null 2>&1; then echo "  користувач $u уже є"; return; fi
  run useradd --system --home-dir "$home" --no-create-home --shell /usr/sbin/nologin "$u"; }
unit() { # name, user, workdir, datadir, execstart, extra
  put "/etc/systemd/system/$1.service" root:root 644 <<EOF
[Unit]
Description=CRM $1 (docs/worker-vps.md)
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=600
StartLimitBurst=10

[Service]
Type=simple
User=$2
Group=$2
WorkingDirectory=$3
EnvironmentFile=/etc/$1.env
# one instance: a second start waits for nothing and exits (the worker also keeps its own pid file in the data folder)
ExecStart=/usr/bin/flock --nonblock $4/.instance.lock $5
Restart=always
RestartSec=5
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
PrivateDevices=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$4
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
RestrictNamespaces=true
LockPersonality=true
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK
CapabilityBoundingSet=
$6

[Install]
WantedBy=multi-user.target
EOF
}
envfile() { # name, content (stdin) — created once, never overwritten (it holds the secrets)
  if [ "$DRY" = 0 ] && [ -f "/etc/$1.env" ]; then echo "  /etc/$1.env уже є — не чіпаю"; cat >/dev/null; return; fi
  put "/etc/$1.env" root:root 600; }

if [ "$MESSENGER" = 1 ]; then
  say "3. Сервіс месенджерів (crm-messenger)"
  mkuser crm-messenger /var/lib/crm-messenger
  run install -d -o root -g root -m 0755 /opt/crm-messenger
  run install -d -o crm-messenger -g crm-messenger -m 0700 /var/lib/crm-messenger
  # code: root-owned, the service only reads it; .env / data / sessions of the checkout are never copied
  run rsync -a --delete --exclude .env --exclude data --exclude node_modules --exclude '*.log' "$REPO/messenger-kit/worker/" /opt/crm-messenger/
  run sh -c "cd /opt/crm-messenger && npm ci --omit=dev --no-audit --no-fund"
  run chown -R root:root /opt/crm-messenger
  envfile crm-messenger <<'EOF'
# Сервіс месенджерів CRM. Права 600, власник root — systemd читає його до запуску. Значення не друкувати й не комітити.
CRM_URL=
CHAT_WORKER_SECRET=
APP_NAME=AlphaDigital CRM
TG_API_ID=
TG_API_HASH=
DATA_DIR=/var/lib/crm-messenger
EOF
  unit crm-messenger crm-messenger /opt/crm-messenger /var/lib/crm-messenger "/usr/bin/node --max-old-space-size=1024 /opt/crm-messenger/worker.mjs" "MemoryMax=1500M"
fi

if [ "$VOICE" = 1 ]; then
  say "4. Розпізнавання розмов (crm-voice): ffmpeg, whisper.cpp ${WHISPER_TAG}, модель ${MODEL}"
  run env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ffmpeg git build-essential cmake
  if [ "$DRY" = 1 ] || [ ! -x /opt/whisper.cpp/build/bin/whisper-cli ]; then
    run git clone --depth 1 --branch "$WHISPER_TAG" https://github.com/ggml-org/whisper.cpp.git /opt/whisper.cpp
    run sh -c "cd /opt/whisper.cpp && cmake -B build -DCMAKE_BUILD_TYPE=Release -DWHISPER_BUILD_TESTS=OFF && cmake --build build -j\$(nproc) --config Release"
  fi
  mkuser crm-voice /var/lib/crm-voice
  run install -d -o root -g root -m 0755 /opt/crm-voice /opt/crm-voice/models
  run install -d -o crm-voice -g crm-voice -m 0700 /var/lib/crm-voice
  run rsync -a --delete --exclude .env --exclude data --exclude models --exclude '*.log' "$REPO/voice-worker/" /opt/crm-voice/
  if [ "$DRY" = 1 ] || [ ! -f "/opt/crm-voice/models/ggml-$MODEL.bin" ]; then
    run curl -L --fail -o "/opt/crm-voice/models/ggml-$MODEL.bin" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-$MODEL.bin"
  fi
  run chown -R root:root /opt/crm-voice
  envfile crm-voice <<EOF
# Розпізнавання розмов CRM. Права 600, власник root. Значення секрету не друкувати й не комітити.
CRM_URL=
VOICE_WORKER_SECRET=
VOICE_PORT=3005
# адреса CRM, з якої браузер надсилає аудіо (через HTTPS-проксі на цьому VPS — docs/worker-vps.md, крок 5)
VOICE_ALLOWED_ORIGINS=
VOICE_DATA_DIR=/var/lib/crm-voice
WHISPER_BIN=/opt/whisper.cpp/build/bin/whisper-cli
WHISPER_MODEL=/opt/crm-voice/models/ggml-$MODEL.bin
FFMPEG_BIN=/usr/bin/ffmpeg
MAX_LOAD=$( [ "$DRY" = 1 ] && echo 4 || nproc )
EOF
  unit crm-voice crm-voice /opt/crm-voice /var/lib/crm-voice "/usr/bin/node /opt/crm-voice/worker.mjs" "MemoryMax=4G
Nice=10"
fi

if [ "$UFW" = 1 ]; then
  say "5. Брандмауер: вхідні заборонені, крім SSH (воркери лише ходять назовні)"
  run env DEBIAN_FRONTEND=noninteractive apt-get install -y ufw
  run ufw default deny incoming
  run ufw default allow outgoing
  run ufw allow OpenSSH
  run ufw --force enable
fi

say "Готово: сервіси встановлено й увімкнено, але НЕ запущено"
run systemctl daemon-reload
[ "$MESSENGER" = 1 ] && run systemctl enable crm-messenger
[ "$VOICE" = 1 ] && run systemctl enable crm-voice
cat <<'EOF'
Далі (docs/worker-vps.md):
  1) sudo nano /etc/crm-messenger.env   (і /etc/crm-voice.env) — заповнити адресу CRM і секрет
  2) sudo systemctl start crm-messenger && journalctl -u crm-messenger -f
  3) Telegram / WhatsApp підключає ЛИШЕ власник: CRM → Налаштування → Месенджери
EOF
