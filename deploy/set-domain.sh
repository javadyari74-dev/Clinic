#!/usr/bin/env bash
# Connects your domain to the online server and turns on HTTPS.
#
#   sudo bash deploy/set-domain.sh cosmeticdoctors.ir          domain + free HTTPS certificate
#   sudo bash deploy/set-domain.sh cosmeticdoctors.ir --http   domain without HTTPS (if the certificate can't be issued)
#   sudo bash deploy/set-domain.sh off                         back to http://server-IP
#
# First point the domain's DNS (A record) at this server's IP. www.<domain> is
# sent to the main address when its DNS points here too.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$DIR/deploy/.env"
SITES="$DIR/deploy/sites"
COMPOSE=(docker compose -f "$DIR/deploy/docker-compose.yml" --env-file "$ENV_FILE")

say()  { printf '\n\033[1;35m== %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mخطا: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "با sudo یا کاربر root اجرا کنید: sudo bash deploy/set-domain.sh دامنهٔ-شما"
[ -f "$ENV_FILE" ] || fail "اول برنامه را نصب کنید: sudo bash deploy/install.sh"
[ $# -ge 1 ] || fail "دامنه را بنویسید، مثلاً: sudo bash deploy/set-domain.sh cosmeticdoctors.ir"

MODE=https FORCE=""
DOMAIN="$1"; shift
for a in "$@"; do
  case "$a" in --http) MODE=http ;; --force) FORCE=1 ;; *) fail "گزینهٔ ناشناخته: $a" ;; esac
done

set_env() {
  if grep -q '^DOMAIN=' "$ENV_FILE"; then
    sed -i "s|^DOMAIN=.*|DOMAIN=$1|" "$ENV_FILE"
  else
    echo "DOMAIN=$1" >> "$ENV_FILE"
  fi
}
restart_caddy() { "${COMPOSE[@]}" up -d --force-recreate caddy >/dev/null; }

mkdir -p "$SITES"
rm -f "$SITES"/*.caddy

if [ "$DOMAIN" = "off" ]; then
  set_env ":80"
  restart_caddy
  say "دامنه برداشته شد؛ برنامه دوباره با http://IP-سرور باز می‌شود"
  exit 0
fi

DOMAIN="${DOMAIN#http://}"; DOMAIN="${DOMAIN#https://}"; DOMAIN="${DOMAIN%%/*}"
DOMAIN="$(printf '%s' "$DOMAIN" | tr 'A-Z' 'a-z' | tr -d '[:space:]')"
DOMAIN="${DOMAIN#www.}"
printf '%s' "$DOMAIN" | grep -Eq '^([a-z0-9-]+\.)+[a-z]{2,}$' || fail "دامنه درست نیست (مثال: cosmeticdoctors.ir)"

# ── Does the domain point at this server? ───────────────────────────────────────
say "بررسی DNS دامنه"
MY_IPS="$(hostname -I 2>/dev/null || true)"
for svc in https://api.ipify.org https://icanhazip.com https://ifconfig.me/ip; do
  ip="$(curl -fsS --max-time 6 "$svc" 2>/dev/null | tr -d '[:space:]')" || ip=""
  printf '%s' "$ip" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' && { MY_IPS="$MY_IPS $ip"; break; }
done
resolve() { getent ahostsv4 "$1" 2>/dev/null | awk '{print $1}' | sort -u | tr '\n' ' '; }
points_here() {
  local got; got="$(resolve "$1")"
  [ -n "$got" ] || return 1
  for g in $got; do case " $MY_IPS " in *" $g "*) return 0 ;; esac; done
  return 1
}
if points_here "$DOMAIN"; then
  echo "✓ $DOMAIN به همین سرور اشاره می‌کند"
elif [ -n "$FORCE" ]; then
  echo "(DNS هنوز به این سرور نمی‌رسد؛ به خواست شما ادامه می‌دهیم)"
else
  got="$(resolve "$DOMAIN")"
  echo "IP این سرور:      $(echo $MY_IPS | tr ' ' '\n' | grep -v '^10\.\|^172\.\|^192\.168\.' | sort -u | tr '\n' ' ')"
  echo "دامنه اشاره می‌کند به: ${got:-هنوز به هیچ‌جا}"
  fail "DNS دامنه هنوز روی این سرور نیست. رکورد A را روی IP سرور بگذارید و چند ساعت بعد دوباره اجرا کنید (یا با --force ادامه دهید)."
fi
WWW=""
if points_here "www.$DOMAIN"; then
  WWW=1; echo "✓ www.$DOMAIN هم اشاره می‌کند؛ به آدرس اصلی فرستاده می‌شود"
else
  echo "(www.$DOMAIN تنظیم نشده؛ فقط $DOMAIN)"
fi

# ── Caddy settings ──────────────────────────────────────────────────────────────
if [ "$MODE" = http ]; then
  set_env "http://$DOMAIN"
  [ -n "$WWW" ] && printf 'http://www.%s {\n\tredir http://%s{uri} permanent\n}\n' "$DOMAIN" "$DOMAIN" > "$SITES/www.caddy"
  URL="http://$DOMAIN"
else
  set_env "$DOMAIN"
  [ -n "$WWW" ] && printf 'www.%s {\n\tredir https://%s{uri} permanent\n}\n' "$DOMAIN" "$DOMAIN" > "$SITES/www.caddy"
  URL="https://$DOMAIN"
fi
say "راه‌اندازی دوبارهٔ وب‌سرور"
restart_caddy

# ── Check ───────────────────────────────────────────────────────────────────────
port=443; [ "$MODE" = http ] && port=80
if [ "$MODE" = http ]; then say "بررسی $URL"; else say "بررسی $URL (گرفتن گواهی HTTPS ممکن است تا ۲ دقیقه طول بکشد)"; fi
for _ in $(seq 1 40); do
  if curl -fsS --max-time 8 --resolve "$DOMAIN:$port:127.0.0.1" -o /dev/null "$URL/api/healthz" 2>/dev/null; then
    say "تمام شد"
    echo "برنامه:            $URL"
    echo "پنل مدیر سامانه:   $URL/platform-admin"
    exit 0
  fi
  sleep 3
done
"${COMPOSE[@]}" logs --tail 25 caddy || true
echo
echo "سایت با $URL باز نشد (لاگ بالا را برای پشتیبانی بفرستید)."
if [ "$MODE" = https ]; then
  echo "اگر گواهی HTTPS گرفته نشد (معمولاً به‌خاطر محدودیت اینترنت بین‌الملل سرور)، فعلاً بدون HTTPS:"
  echo "  sudo bash deploy/set-domain.sh $DOMAIN --http"
fi
echo "برگشت به حالت قبل (http://IP-سرور):  sudo bash deploy/set-domain.sh off"
exit 1
