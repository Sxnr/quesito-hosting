#!/usr/bin/env bash
# =========================================================
# Actualizar el panel (código nuevo de GitHub → compilar → reiniciar)
#   sudo bash /opt/completo-hosting/deploy/actualizar.sh
# ---------------------------------------------------------
# Funciona tanto si el panel corre como root como si ya corre con
# el usuario "quesito" (deploy/sin-root): cada paso se hace con el
# dueño de la carpeta, así no quedan archivos de root mezclados.
#  1. Baja los cambios de main (sin borrar cambios locales)
#  2. Backend: dependencias, migraciones y compilación
#  3. Frontend: dependencias y compilación
#  4. Nginx: instala nginx.conf si cambió (vuelve al anterior si falla)
#  5. Reinicia el panel y verifica que responda
#  6. Limpieza: cachés de npm/pip/apt, paquetes viejos, logs antiguos
# =========================================================
set -euo pipefail

APP_DIR=/opt/completo-hosting
APP=completo-hosting-backend
FECHA=$(date +%F-%H%M)

paso() { printf '\n\e[1;36m== %s\e[0m\n' "$*"; }
ok()   { printf '  \e[32m✔\e[0m %s\n' "$*"; }
warn() { printf '  \e[33m⚠\e[0m %s\n' "$*"; }
fail() { printf '  \e[31m✘ %s\e[0m\n' "$*"; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "Ejecuta como root: sudo bash $0"
OWNER=$(stat -c %U "$APP_DIR")
# Con sudo el PATH queda sin Node (nvm): se busca solo
# shellcheck source=deploy/node-env.sh
. "$(dirname "$(readlink -f "$0")")/node-env.sh"
find_node
command -v pm2 >/dev/null || fail "PM2 no está instalado: npm install -g pm2"
run() {  # corre un comando como el dueño del panel
  if [ "$OWNER" = root ]; then "$@"
  else sudo -u "$OWNER" -H env PATH="$NODE_DIR:/usr/local/bin:/usr/bin:/bin" "$@"; fi
}
echo "Panel en $APP_DIR (usuario: $OWNER)"

paso "1. Código"
cd "$APP_DIR"
# git va como root (tiene las credenciales de GitHub); después se le
# devuelven los archivos al dueño del panel
G=(git -c safe.directory="$APP_DIR" -C "$APP_DIR")
ANTES=$("${G[@]}" rev-parse --short HEAD)
"${G[@]}" fetch -q origin main
if ! "${G[@]}" merge -q --ff-only FETCH_HEAD; then
  "${G[@]}" status --short | head -10
  fail "Hay cambios locales que chocan con los nuevos. Revísalos (git status) o descártalos con: git -C $APP_DIR reset --hard origin/main"
fi
[ "$OWNER" = root ] || chown -R "$OWNER:$OWNER" "$APP_DIR"
AHORA=$("${G[@]}" rev-parse --short HEAD)
[ "$ANTES" = "$AHORA" ] && ok "Ya estaba al día ($AHORA)" || ok "$ANTES → $AHORA"

# Helper de root (modo sin root): se reinstala si cambió en el código
HELPER=/usr/local/sbin/quesito-helper
if [ -f "$HELPER" ] && ! cmp -s "$APP_DIR/deploy/sin-root/quesito-helper" "$HELPER"; then
  install -o root -g root -m 0755 "$APP_DIR/deploy/sin-root/quesito-helper" "$HELPER"
  ok "quesito-helper actualizado"
fi
# Salud de los discos (Equipo y red): smartctl
if ! command -v smartctl >/dev/null 2>&1 && command -v apt-get >/dev/null 2>&1; then
  if DEBIAN_FRONTEND=noninteractive apt-get install -y -qq smartmontools >/dev/null 2>&1; then
    ok "smartmontools instalado (salud de los discos)"
  else
    warn "No se pudo instalar smartmontools; la salud de los discos quedará sin datos"
  fi
fi
# Comando "quesito" (estado, logs, reiniciar…)
if ! cmp -s "$APP_DIR/deploy/quesito" /usr/local/bin/quesito 2>/dev/null; then
  install -o root -g root -m 0755 "$APP_DIR/deploy/quesito" /usr/local/bin/quesito
  ok "Comando quesito instalado/actualizado"
fi

paso "2. Backend"
cd "$APP_DIR/backend"
run npm ci --no-audit --no-fund --loglevel=error
run npm run -s migrate
run npm run -s build
ok "Compilado"

paso "3. Frontend"
cd "$APP_DIR/frontend"
run npm ci --no-audit --no-fund --loglevel=error
run npm run -s build >/dev/null
chmod -R o+rX dist
ok "Compilado"

paso "4. Nginx"
SITE=$(grep -lE 'server_name[^;]*quesitohosting\.shop' /etc/nginx/sites-enabled/* 2>/dev/null | head -1 || true)
if [ -z "$SITE" ]; then
  warn "No encontré el sitio del panel en /etc/nginx/sites-enabled: no se toca"
else
  SITE_REAL=$(readlink -f "$SITE")
  # Se compara sin el bloque map (algunos servidores lo tienen en otro archivo)
  strip() { sed '/^map \$http_upgrade \$connection_upgrade {/,/^}/d' "$1"; }
  if diff -q <(strip "$APP_DIR/nginx.conf") <(strip "$SITE_REAL") >/dev/null; then
    ok "Sin cambios"
  else
    cp "$SITE_REAL" "/root/respaldo-nginx-$FECHA.conf"
    cp "$APP_DIR/nginx.conf" "$SITE_REAL"
    nginx -t >/dev/null 2>&1 || sed -i '/^map \$http_upgrade \$connection_upgrade {/,/^}/d' "$SITE_REAL"
    if nginx -t >/dev/null 2>&1; then
      systemctl reload nginx 2>/dev/null || nginx -s reload || warn "No se pudo recargar Nginx: hazlo con systemctl reload nginx"
      ok "nginx.conf nuevo instalado (el anterior quedó en /root/respaldo-nginx-$FECHA.conf)"
    else
      cp "/root/respaldo-nginx-$FECHA.conf" "$SITE_REAL"
      nginx -t 2>&1 | tail -3
      warn "El nginx.conf nuevo no es válido: se dejó el anterior"
    fi
  fi
fi

paso "5. Reiniciar el panel"
# Se vuelve a crear desde ecosystem.config.js para que tome sus ajustes
# (pm2 restart no relee el archivo: plazo de apagado, treekill…)
cd "$APP_DIR"
run pm2 delete "$APP" >/dev/null 2>&1 || true
run pm2 start ecosystem.config.js --env production >/dev/null
run pm2 save >/dev/null
for _ in $(seq 1 30); do
  curl -fsS http://127.0.0.1:3001/health >/dev/null 2>&1 && break
  sleep 1
done
curl -fsS http://127.0.0.1:3001/health >/dev/null 2>&1 \
  || { run pm2 logs "$APP" --nostream --lines 30; fail "El backend no responde (logs arriba)"; }
ok "Panel corriendo"

paso "6. Limpieza"
# Solo cosas que se vuelven a generar solas: nunca mundos, bots, backups ni .env
libre() { df -Pk / | awk 'NR==2 {print $4}'; }
ANTES_KB=$(libre)
OWNER_HOME=$(getent passwd "$OWNER" | cut -d: -f6)
# Caché de npm y pip (descargas de otras actualizaciones e instalaciones de bots)
run npm cache clean --force >/dev/null 2>&1 || true
[ "$OWNER" = root ] || npm cache clean --force >/dev/null 2>&1 || true
for h in "$OWNER_HOME" /root; do
  [ -n "$h" ] && rm -rf "$h/.cache/pip" "$h/.cache/node-gyp" 2>/dev/null || true
done
rm -rf "$APP_DIR/backend/node_modules/.cache" "$APP_DIR/frontend/node_modules/.cache" "$APP_DIR/frontend/node_modules/.vite" 2>/dev/null || true
# Paquetes .deb ya instalados y dependencias/kernels viejos que nadie usa
if command -v apt-get >/dev/null 2>&1; then
  apt-get clean -qq >/dev/null 2>&1 || true
  DEBIAN_FRONTEND=noninteractive apt-get autoremove -y -qq >/dev/null 2>&1 || true
fi
# Registros del sistema: se guardan las últimas 2 semanas
command -v journalctl >/dev/null 2>&1 && journalctl --vacuum-time=14d >/dev/null 2>&1 || true
# Logs del panel enormes: se dejan las últimas 20 000 líneas
for f in /var/log/completo-hosting/*.log; do
  [ -f "$f" ] || continue
  if [ "$(stat -c %s "$f")" -gt $((200 * 1024 * 1024)) ]; then
    tail -n 20000 "$f" > "$f.tmp" && cat "$f.tmp" > "$f"; rm -f "$f.tmp"
  fi
done
# Respaldos de nginx.conf de actualizaciones anteriores: se guardan los 3 últimos
{ ls -1t /root/respaldo-nginx-*.conf 2>/dev/null | tail -n +4 | xargs -r rm -f; } || true
LIBERADO_MB=$(( ($(libre) - ANTES_KB) / 1024 ))
[ "$LIBERADO_MB" -gt 0 ] && ok "Liberados $LIBERADO_MB MB" || ok "No había basura que borrar"
printf '\n\e[1;32m✅ Actualizado.\e[0m\n'
