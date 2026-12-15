#!/usr/bin/env bash
# =========================================================
# Instala Adminer para el panel (Bases de datos → Adminer)
#   sudo bash /opt/completo-hosting/deploy/adminer/instalar.sh
# ---------------------------------------------------------
#  1. PHP-FPM con los drivers de PostgreSQL y MySQL/MariaDB
#  2. Adminer (versión fija, verificada con sha256) + el envoltorio
#     del panel en /usr/share/quesito-adminer
#  3. Revisa que Nginx tenga el bloque /adminer/ (viene en nginx.conf;
#     actualizar.sh lo instala)
# Se puede correr de nuevo sin problema (también para actualizar).
# =========================================================
set -euo pipefail

VERSION=5.4.1
SHA256=3f65364b4cc96b5e4cae1b3e448b7b6fa42b0da1eeba78bed9b3774ade830fce
DEST=/usr/share/quesito-adminer
HERE=$(dirname "$(readlink -f "$0")")

ok()   { printf '  \e[32m✔\e[0m %s\n' "$*"; }
warn() { printf '  \e[33m⚠\e[0m %s\n' "$*"; }
fail() { printf '  \e[31m✘ %s\e[0m\n' "$*"; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "Ejecuta como root: sudo bash $0"

echo "== 1. PHP"
PKGS=(php-fpm php-pgsql php-mysql)
apt-get update -qq || warn "apt-get update tuvo errores (algún repositorio de /etc/apt/sources.list.d está mal). Sigo igual."
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "${PKGS[@]}" >/dev/null
PHPV=$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;')
systemctl enable -q --now "php$PHPV-fpm"
SOCK=/run/php/php$PHPV-fpm.sock
[ -S "$SOCK" ] || fail "No encontré el socket de PHP-FPM ($SOCK)"
ok "PHP $PHPV-fpm activo"

echo "== 2. Adminer $VERSION"
install -d -m 0755 "$DEST"
TMP=$(mktemp)
curl -fsSL -o "$TMP" "https://github.com/vrana/adminer/releases/download/v$VERSION/adminer-$VERSION.php" \
  || fail "No se pudo descargar Adminer"
echo "$SHA256  $TMP" | sha256sum -c --quiet - || { rm -f "$TMP"; fail "La descarga no coincide con el sha256 esperado"; }
install -o root -g root -m 0644 "$TMP" "$DEST/adminer.php"
rm -f "$TMP"
install -o root -g root -m 0644 "$HERE/index.php" "$DEST/index.php"
ok "Instalado en $DEST"

echo "== 3. Nginx"
SITE=$(grep -lE 'server_name[^;]*quesitohosting\.shop' /etc/nginx/sites-enabled/* 2>/dev/null | head -1 || true)
if [ -z "$SITE" ] || ! grep -q '_adminer_auth' "$(readlink -f "$SITE")"; then
  warn "El sitio del panel todavía no tiene el bloque /adminer/: corre deploy/actualizar.sh"
else
  REAL=$(readlink -f "$SITE")
  if [ "$PHPV" != "8.2" ]; then
    sed -i "s#unix:/run/php/php[0-9.]*-fpm.sock#unix:$SOCK#" "$REAL"
  fi
  nginx -t -q && systemctl reload nginx && ok "Nginx listo"
fi

printf '\n\e[1;32m✅ Adminer listo.\e[0m Ábrelo desde el panel: Bases de datos → Adminer.\n'
