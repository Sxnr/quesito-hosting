#!/usr/bin/env bash
# =========================================================
# Reinstalación limpia del panel en el servidor (BORRA DATOS)
#   sudo bash deploy/reinstalar-panel.sh [usuario_admin]
# ---------------------------------------------------------
#  1. Respalda la base de datos y el .env en /root
#  2. Detiene el panel
#  3. Borra y recrea la base de datos (dueño = usuario del panel)
#  4. Borra los servidores de Minecraft del panel (conserva JARs y bots)
#  5. Actualiza el .env con la configuración de red nueva
#  6. Compila, migra y crea el usuario admin
#  7. Instala nginx.conf (vuelve al anterior si falla)
#  8. Arranca el panel con PM2 y verifica que responda
# =========================================================
set -euo pipefail

APP_DIR=/opt/completo-hosting
BACKEND=$APP_DIR/backend
ENV_FILE=$BACKEND/.env
ADMIN_USER="${1:-admin}"
FECHA=$(date +%F-%H%M)

paso() { printf '\n\e[1;36m== %s\e[0m\n' "$*"; }
ok()   { printf '  \e[32m✔\e[0m %s\n' "$*"; }
fail() { printf '  \e[31m✘ %s\e[0m\n' "$*"; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "Ejecuta como root (sudo)"
[ -f "$ENV_FILE" ] || fail "No existe $ENV_FILE"

# Usuario de la base de datos a partir de DATABASE_URL (sin mostrar la clave)
DB_USER=$(sed -nE 's#^DATABASE_URL=[a-z]+://([^:@/]+).*#\1#p' "$ENV_FILE")
[ -n "$DB_USER" ] || fail "No se pudo leer el usuario de DATABASE_URL en el .env"
DB_NAME=$(sed -nE 's#^DATABASE_URL=[^?]*/([A-Za-z0-9_]+)(\?.*)?$#\1#p' "$ENV_FILE")
PG_PORT=$(sed -nE 's#^DATABASE_URL=[a-z]+://[^@]*@[^:/]+:([0-9]+)/.*#\1#p' "$ENV_FILE")
PG_PORT=${PG_PORT:-5432}
[ -n "$DB_NAME" ] || fail "No se pudo leer el nombre de la base de datos de DATABASE_URL"
echo "Base de datos: $DB_NAME · puerto $PG_PORT · usuario $DB_USER"

paso "1. Respaldo"
sudo -u postgres pg_dump -p "$PG_PORT" "$DB_NAME" > "/root/respaldo-panel-$FECHA.sql" 2>/dev/null \
  && ok "Base de datos → /root/respaldo-panel-$FECHA.sql" \
  || ok "No había base de datos que respaldar"
cp "$ENV_FILE" "/root/respaldo-env-$FECHA"
ok ".env → /root/respaldo-env-$FECHA"

paso "2. Detener el panel"
pm2 delete all >/dev/null 2>&1 || true
ok "PM2 detenido"

paso "3. Base de datos nueva (dueño: $DB_USER)"
sudo -u postgres psql -p "$PG_PORT" -q -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS $DB_NAME WITH (FORCE)" \
  -c "CREATE DATABASE $DB_NAME OWNER \"$DB_USER\""
ok "Base de datos $DB_NAME recreada"

paso "4. Servidores de Minecraft del panel"
MC_DIR=$(sed -nE 's#^MC_SERVERS_DIR=(.*)#\1#p' "$ENV_FILE")
MC_DIR=${MC_DIR:-$APP_DIR/minecraft/servers}
case "$MC_DIR" in
  "$APP_DIR"/*) rm -rf "${MC_DIR:?}"/* && ok "Vaciado $MC_DIR (JARs y bots se conservan)" ;;
  *) ok "MC_SERVERS_DIR fuera del proyecto ($MC_DIR): no se toca" ;;
esac

paso "5. Configuración (.env)"
set_env() {  # set_env CLAVE VALOR  → reemplaza o agrega
  if grep -qE "^$1=" "$ENV_FILE"; then sed -i "s#^$1=.*#$1=$2#" "$ENV_FILE"
  else printf '%s=%s\n' "$1" "$2" >> "$ENV_FILE"; fi
}
set_env NODE_ENV production
set_env MC_NETWORK_MODE public_ip
set_env MC_PORT_SCAN_LIMIT 36
set_env MC_DDNS_INTERVAL_MIN 5
grep -qE '^MC_DOMAIN=.+' "$ENV_FILE" || set_env MC_DOMAIN quesitohosting.shop
JWT_LEN=$(sed -nE 's#^JWT_SECRET=(.*)#\1#p' "$ENV_FILE" | tr -d '\n' | wc -c)
if [ "$JWT_LEN" -lt 32 ]; then set_env JWT_SECRET "$(openssl rand -hex 48)"; ok "JWT_SECRET nuevo generado"; fi
grep -qE '^CLOUDFLARE_API_TOKEN=.+' "$ENV_FILE" && grep -qE '^CLOUDFLARE_ZONE_ID=.+' "$ENV_FILE" \
  && ok "Cloudflare configurado (token + zone id)" \
  || printf '  \e[33m⚠\e[0m Falta CLOUDFLARE_API_TOKEN o CLOUDFLARE_ZONE_ID: el dominio de Minecraft no funcionará\n'
ok "Red: MC_NETWORK_MODE=public_ip · puertos 25565–25600 · DDNS cada 5 min"

paso "6. Backend y frontend"
cd "$BACKEND"
npm ci --no-audit --no-fund --loglevel=error
npm run -s migrate
npm run -s build
ok "Backend compilado"
echo
echo "  ── Usuario admin (GUARDA ESTA CONTRASEÑA) ──"
npm run -s create-admin -- "$ADMIN_USER" | grep -E 'Usuario|Contraseña'
cd "$APP_DIR/frontend"
npm ci --no-audit --no-fund --loglevel=error
npm run -s build >/dev/null
ok "Frontend compilado"

paso "7. Nginx"
SITE=$(grep -lE 'server_name[^;]*quesitohosting\.shop' /etc/nginx/sites-enabled/* 2>/dev/null | head -1 || true)
SITE_REAL=$(readlink -f "${SITE:-/etc/nginx/sites-available/quesitohosting}")
[ -f "$SITE_REAL" ] && cp "$SITE_REAL" "/root/respaldo-nginx-$FECHA.conf"
cp "$APP_DIR/nginx.conf" "$SITE_REAL"
# Solo se crea el enlace si el sitio aún no estaba habilitado
[ -n "$SITE" ] || ln -sf "$SITE_REAL" /etc/nginx/sites-enabled/"$(basename "$SITE_REAL")"
if ! nginx -t >/dev/null 2>&1; then
  # Si el map ya existe en otro archivo, se quita del nuestro y se prueba de nuevo
  sed -i '/^map \$http_upgrade \$connection_upgrade {/,/^}/d' "$SITE_REAL"
  if ! nginx -t >/dev/null 2>&1; then
    [ -f "/root/respaldo-nginx-$FECHA.conf" ] && cp "/root/respaldo-nginx-$FECHA.conf" "$SITE_REAL"
    nginx -t 2>&1 | tail -3
    fail "nginx.conf nuevo no es válido: se restauró el anterior"
  fi
fi
systemctl reload nginx
ok "Nginx actualizado ($SITE_REAL)"

paso "8. Arrancar el panel"
mkdir -p /var/log/completo-hosting
cd "$APP_DIR"
pm2 start ecosystem.config.js --env production >/dev/null
pm2 save >/dev/null
for i in $(seq 1 20); do
  curl -fsS http://127.0.0.1:3001/health >/dev/null 2>&1 && break
  sleep 1
done
curl -fsS http://127.0.0.1:3001/health >/dev/null 2>&1 \
  || { pm2 logs --nostream --lines 30; fail "El backend no responde (logs arriba)"; }
ok "Panel corriendo en el puerto 3001"
DDNS=$(pm2 logs --nostream --lines 60 2>/dev/null | grep -E 'DDNS' | tail -2 || true)
[ -n "$DDNS" ] && echo "$DDNS" | sed 's/^/  /'

printf '\n\e[1;32m✅ Listo.\e[0m Entra a https://dashboard.quesitohosting.shop con el usuario "%s".\n' "$ADMIN_USER"
