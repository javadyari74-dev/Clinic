#!/usr/bin/env bash
# Installs (or updates) the online clinic server on Ubuntu 22.04 / 24.04.
#
#   sudo bash deploy/install.sh
#
# Run it again later to update to the newest code: it pulls, rebuilds and
# restarts; the data and settings stay.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$DIR/deploy/.env"
COMPOSE=(docker compose -f "$DIR/deploy/docker-compose.yml" --env-file "$ENV_FILE")

say()  { printf '\n\033[1;35m== %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mخطا: %s\033[0m\n' "$*" >&2; exit 1; }
# Drops anything typed or pasted ahead of time, so it can't answer the next question.
flush_input() { local junk; while read -r -t 0.2 junk </dev/tty; do :; done 2>/dev/null || true; }
ask()  { local reply; flush_input; read -r -p "$1" reply </dev/tty; printf '%s' "$reply"; }

[ "$(id -u)" -eq 0 ] || fail "با sudo یا کاربر root اجرا کنید: sudo bash deploy/install.sh"

# ── 1. Docker and git (from Ubuntu's own repositories) ──────────────────────────
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  say "نصب Docker"
  apt-get update
  apt-get install -y docker.io docker-compose-v2 git openssl curl
  systemctl enable --now docker
fi

# ── 2. Swap: building the app needs more memory than a small server has ─────────
if [ "$(swapon --noheadings | wc -l)" -eq 0 ] && [ ! -f /swapfile ]; then
  say "ساخت ۲ گیگابایت swap"
  if fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile; then
    grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  else
    rm -f /swapfile
    echo "(swap ساخته نشد؛ ادامه می‌دهیم)"
  fi
fi

# ── 3. Docker Hub mirror (Docker Hub refuses Iranian IP addresses) ───────────────
if ! timeout 120 docker pull -q node:22-bookworm-slim >/dev/null 2>&1; then
  say "دسترسی مستقیم به Docker Hub ممکن نیست"
  echo "آدرس میرور داکر را وارد کنید (از پشتیبانی سرور بپرسید؛ مثلاً https://docker.arvancloud.ir)"
  MIRROR="$(ask "آدرس میرور: ")"
  [ -n "$MIRROR" ] || fail "بدون میرور نمی‌شود ادامه داد"
  case "$MIRROR" in http*://*) ;; *) MIRROR="https://$MIRROR" ;; esac
  mkdir -p /etc/docker
  printf '{\n  "registry-mirrors": ["%s"]\n}\n' "$MIRROR" > /etc/docker/daemon.json
  systemctl restart docker
  timeout 300 docker pull -q node:22-bookworm-slim >/dev/null || fail "با این میرور هم دانلود نشد: $MIRROR"
fi

# ── 4. npm registry (packages the app is built from) ────────────────────────────
NPM_REGISTRY_DEFAULT="https://registry.npmjs.org/"
if [ -f "$ENV_FILE" ] && grep -q '^NPM_REGISTRY=' "$ENV_FILE"; then
  NPM_REGISTRY="$(grep '^NPM_REGISTRY=' "$ENV_FILE" | cut -d= -f2-)"
elif curl -fsS --max-time 20 -o /dev/null "${NPM_REGISTRY_DEFAULT}pnpm"; then
  NPM_REGISTRY="$NPM_REGISTRY_DEFAULT"
else
  say "دسترسی به npm ممکن نیست"
  NPM_REGISTRY="$(ask "آدرس میرور npm را وارد کنید (از پشتیبانی سرور بپرسید): ")"
  [ -n "$NPM_REGISTRY" ] || fail "بدون میرور npm نمی‌شود ادامه داد"
fi

# ── 5. Latest code ───────────────────────────────────────────────────────────────
if [ -d "$DIR/.git" ]; then
  say "دریافت آخرین نسخهٔ کد"
  git -C "$DIR" pull --ff-only || echo "(دریافت نسخهٔ جدید انجام نشد؛ با همین نسخه ادامه می‌دهیم)"
fi

# ── 6. Settings (asked only the first time) ─────────────────────────────────────
if [ ! -f "$ENV_FILE" ]; then
  say "تنظیمات اولیه"
  echo "دامنه‌ای که به IP این سرور اشاره می‌کند (مثلاً app.example.ir)."
  echo "اگر هنوز دامنه ندارید خالی بگذارید: برنامه موقتاً با http://IP-سرور باز می‌شود."
  while :; do
    DOMAIN="${DOMAIN-$(ask "دامنه (بدون دامنه: فقط Enter): ")}"
    DOMAIN="${DOMAIN#http://}"; DOMAIN="${DOMAIN#https://}"; DOMAIN="${DOMAIN%%/*}"
    DOMAIN="$(printf '%s' "$DOMAIN" | tr 'A-Z' 'a-z' | tr -d '[:space:]')"
    if [ -z "$DOMAIN" ] || printf '%s' "$DOMAIN" | grep -Eq '^([a-z0-9-]+\.)+[a-z]{2,}$'; then
      case "$DOMAIN" in *arvancloud.ir|*iranserver.com|focker.ir|*runflare.com|*liara.ir)
        echo "این آدرس میرور است، نه دامنهٔ شما."; unset DOMAIN; continue ;;
      esac
      break
    fi
    echo "دامنه درست نیست (مثال: app.example.ir)"; unset DOMAIN
  done
  while :; do
    ADMIN_USER="${ADMIN_USER:-$(ask "نام کاربری مدیر سامانه (انگلیسی، مثلاً admin): ")}"
    ADMIN_USER="$(printf '%s' "$ADMIN_USER" | tr 'A-Z' 'a-z' | tr -d '[:space:]')"
    printf '%s' "$ADMIN_USER" | grep -Eq '^[a-z0-9_.-]{3,40}$' && break
    echo "نام کاربری: ۳ تا ۴۰ حرف انگلیسی یا عدد"; ADMIN_USER=""
  done
  if [ -z "${ADMIN_PASSWORD:-}" ]; then
    echo "(موقع تایپ رمز چیزی نشان داده نمی‌شود؛ عادی است)"
    while :; do
      flush_input
      read -r -s -p "رمز مدیر سامانه (دست‌کم ۱۰ حرف): " ADMIN_PASSWORD </dev/tty; echo
      [ "${#ADMIN_PASSWORD}" -ge 10 ] && break
      echo "رمز کوتاه است."
    done
  fi
  umask 077
  cat > "$ENV_FILE" <<EOF
DOMAIN=${DOMAIN:-:80}
JWT_SECRET=$(openssl rand -hex 32)
PLATFORM_ADMIN_USERNAME=${ADMIN_USER}
PLATFORM_ADMIN_PASSWORD=${ADMIN_PASSWORD}
NPM_REGISTRY=${NPM_REGISTRY}
EOF
  chmod 600 "$ENV_FILE"
elif ! grep -q '^NPM_REGISTRY=' "$ENV_FILE"; then
  echo "NPM_REGISTRY=${NPM_REGISTRY}" >> "$ENV_FILE"
fi

# ── 7. Build and start ───────────────────────────────────────────────────────────
say "ساخت و اجرای برنامه (بار اول چند دقیقه طول می‌کشد)"
"${COMPOSE[@]}" up -d --build
docker image prune -f >/dev/null 2>&1 || true

say "منتظر بالا آمدن برنامه"
ok=""
for _ in $(seq 1 60); do
  if "${COMPOSE[@]}" exec -T app node -e "fetch('http://127.0.0.1:8080/api/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
    ok=1; break
  fi
  sleep 3
done
[ -n "$ok" ] || { "${COMPOSE[@]}" logs --tail 40 app; fail "برنامه بالا نیامد (لاگ بالا را برای پشتیبانی بفرستید)"; }

DOMAIN_NOW="$(grep '^DOMAIN=' "$ENV_FILE" | cut -d= -f2-)"
if [ "$DOMAIN_NOW" = ":80" ] || [ -z "$DOMAIN_NOW" ]; then
  IP=""
  for svc in https://api.ipify.org https://ifconfig.me/ip https://icanhazip.com https://ipinfo.io/ip; do
    IP="$(curl -fsS --max-time 6 "$svc" 2>/dev/null | tr -d '[:space:]')" || IP=""
    printf '%s' "$IP" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' && break
    IP=""
  done
  URL="http://${IP:-IP-عمومی-سرور}"
  NOTE="(موقت و بدون رمزنگاری؛ بعد از گرفتن دامنه: sudo bash deploy/set-domain.sh دامنهٔ-شما)"
else
  case "$DOMAIN_NOW" in http://*) URL="$DOMAIN_NOW" ;; *) URL="https://$DOMAIN_NOW" ;; esac
  NOTE=""
fi
say "تمام شد"
echo "برنامه:            $URL"
echo "پنل مدیر سامانه:   $URL/platform-admin"
[ -n "$NOTE" ] && echo "$NOTE"
