#!/usr/bin/env bash
# =========================================================
# Panel sin root — mueve el panel al usuario "quesito"
#   sudo bash deploy/sin-root/migrar-a-usuario.sh
#   sudo bash deploy/sin-root/migrar-a-usuario.sh --deshacer
# ---------------------------------------------------------
# Hoy el backend corre como root: si un plugin de Minecraft, un
# bot o el propio panel tuviera un fallo, el atacante tendría el
# equipo entero. Este script:
#   1. Crea el usuario "quesito" (sin contraseña, no entra por SSH)
#   2. Le pasa el panel y las carpetas de datos (te muestra cuáles)
#   3. Instala /usr/local/sbin/quesito-helper y una regla de sudo
#      que SOLO permite ese programa (recargar Nginx, sitios web,
#      apagar el equipo, reiniciar servicios de la lista…)
#   4. Mueve el proceso de PM2 de root a "quesito" (arranca solo
#      al prender el equipo) y verifica que el panel responda
# Si algo falla, vuelve a dejar todo como estaba.
# =========================================================
set -Eeuo pipefail

APP_DIR=/opt/completo-hosting
BACKEND=$APP_DIR/backend
U=quesito
HOME_U=/home/$U
APP=completo-hosting-backend
LOGS=/var/log/completo-hosting
HELPER=/usr/local/sbin/quesito-helper
SUDOERS=/etc/sudoers.d/quesito
CONF=/etc/quesito/helper.conf

paso() { printf '\n\e[1;36m== %s\e[0m\n' "$*"; }
ok()   { printf '  \e[32m✔\e[0m %s\n' "$*"; }
warn() { printf '  \e[33m⚠\e[0m %s\n' "$*"; }
fail() { printf '  \e[31m✘ %s\e[0m\n' "$*"; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "Ejecuta como root: sudo bash $0"
[ -d "$BACKEND" ] || fail "No existe $BACKEND"
command -v sudo >/dev/null || { apt-get install -y -qq sudo >/dev/null && ok "sudo instalado"; }
# Con sudo el PATH queda sin Node (nvm): se busca solo
# shellcheck source=deploy/node-env.sh
. "$(dirname "$(readlink -f "$0")")/../node-env.sh"
find_node
command -v pm2 >/dev/null || fail "PM2 no está instalado: npm install -g pm2"
PM2=$(command -v pm2)

as_u() { sudo -u "$U" -H env PATH="$NODE_DIR:/usr/local/bin:/usr/bin:/bin" "$@"; }

health() {
  for _ in $(seq 1 30); do
    curl -fsS http://127.0.0.1:3001/health >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

# Carpetas de datos que usa el panel (según su .env)
data_dirs() {
  (cd "$BACKEND" && node dist/config/dataDirs.js)
  local imp
  imp=$(sed -nE 's#^MC_IMPORT_DIRS=(.*)#\1#p' "$BACKEND/.env" | tr ',' '\n')
  [ -n "$imp" ] || imp=/mc
  for d in $imp; do [ -d "$d" ] && echo "$d"; done
  return 0
}

# Lista segura: nunca la raíz del sistema ni carpetas del sistema
safe_dir() {
  case "$1" in
    /|/bin|/boot|/dev|/etc|/home|/lib|/lib64|/opt|/proc|/root|/run|/sbin|/srv|/sys|/tmp|/usr|/var|/var/lib|/mnt|/media) return 1 ;;
    /*) return 0 ;;
    *) return 1 ;;
  esac
}

# ── Deshacer ──────────────────────────────────────────────
if [ "${1:-}" = "--deshacer" ]; then
  paso "Volver a correr el panel como root"
  id "$U" >/dev/null 2>&1 && as_u "$PM2" delete "$APP" >/dev/null 2>&1 || true
  id "$U" >/dev/null 2>&1 && as_u "$PM2" save --force >/dev/null 2>&1 || true
  systemctl disable --now "pm2-$U" >/dev/null 2>&1 || true
  rm -f "$SUDOERS"
  ok "Regla de sudo quitada (el helper queda instalado, no hace nada sin la regla)"
  for d in "$APP_DIR" $(data_dirs) "$LOGS"; do
    [ -e "$d" ] && safe_dir "$d" && chown -R root:root "$d"
  done
  ok "Carpetas devueltas a root"
  cd "$APP_DIR" && "$PM2" start ecosystem.config.js --env production >/dev/null && "$PM2" save >/dev/null
  health && ok "Panel corriendo otra vez como root" || fail "El panel no responde: revisa pm2 logs $APP"
  exit 0
fi

# ── 0. Revisiones ─────────────────────────────────────────
paso "0. Revisiones"
[ -f "$BACKEND/dist/config/dataDirs.js" ] || fail "Falta compilar el backend con la versión nueva (cd $BACKEND && npm run build)"
[ -f "$APP_DIR/deploy/sin-root/quesito-helper" ] || fail "Falta deploy/sin-root/quesito-helper: actualiza el código primero"
mapfile -t DIRS < <(data_dirs | sort -u)
echo "  Se le pasarán al usuario \"$U\" estas carpetas (y todo lo que tienen):"
echo "    $APP_DIR"
for d in "${DIRS[@]}"; do
  safe_dir "$d" || fail "Carpeta peligrosa en la configuración: '$d'. Revisa el .env"
  printf '    %s%s\n' "$d" "$([ -e "$d" ] || echo '  (aún no existe, se crea)')"
done
echo "    $LOGS"
echo
warn "El panel se reinicia: los servidores de Minecraft, Terraria, TeamSpeak y los bots se apagan"
warn "un momento (guardando los mundos) y los que estaban encendidos vuelven a prender solos."
read -r -p "  ¿Seguimos? [s/N] " r
[[ "$r" =~ ^[sS]$ ]] || { echo "  Cancelado."; exit 0; }

# ── 1. Usuario ────────────────────────────────────────────
paso "1. Usuario $U"
if id "$U" >/dev/null 2>&1; then
  ok "Ya existía"
else
  useradd --create-home --home-dir "$HOME_U" --shell /bin/bash --comment "Quesito Hosting" "$U"
  passwd -l "$U" >/dev/null
  ok "Creado (sin contraseña: solo se entra con sudo -iu $U)"
fi
# Si Node está en /root (nvm), $U no lo puede usar: se deja en /usr/local
share_node "$U"
PM2=$(command -v pm2)

# ── 2. Helper + sudo ──────────────────────────────────────
paso "2. Helper y sudo limitado"
install -o root -g root -m 0755 "$APP_DIR/deploy/sin-root/quesito-helper" "$HELPER"
WEB_DIR=$(cd "$BACKEND" && node -e "require('dotenv/config');console.log(require('path').resolve(require('./dist/config/webhosting').WEB_MODULE_CONFIG.baseDir))")
mkdir -p /etc/quesito "$WEB_DIR"
cat > "$CONF.tmp" <<EOF
# Lo lee $HELPER (dueño root). Los sitios web solo pueden apuntar dentro de WEB_DIR.
WEB_DIR=$WEB_DIR
EOF
install -o root -g root -m 0644 "$CONF.tmp" "$CONF" && rm -f "$CONF.tmp"
echo "$U ALL=(root) NOPASSWD: $HELPER" > "$SUDOERS.tmp"
chmod 0440 "$SUDOERS.tmp"
visudo -cqf "$SUDOERS.tmp" || { rm -f "$SUDOERS.tmp"; fail "La regla de sudo no es válida"; }
mv "$SUDOERS.tmp" "$SUDOERS"
ok "$HELPER instalado; $U solo puede ejecutar ese programa como root"

# ── 3. Detener la versión root ────────────────────────────
paso "3. Detener el panel (root)"
"$PM2" stop "$APP" >/dev/null 2>&1 || true
ok "Detenido"

rollback() {
  warn "Algo falló: vuelvo a dejar el panel como root"
  as_u "$PM2" delete "$APP" >/dev/null 2>&1 || true
  rm -f "$SUDOERS"
  for d in "$APP_DIR" "${DIRS[@]}" "$LOGS"; do [ -e "$d" ] && chown -R root:root "$d"; done
  "$PM2" start "$APP" >/dev/null 2>&1 || (cd "$APP_DIR" && "$PM2" start ecosystem.config.js --env production >/dev/null)
  exit 1
}
trap rollback ERR

# ── 4. Dueño de las carpetas ──────────────────────────────
paso "4. Pasar las carpetas a $U"
mkdir -p "$LOGS"
for d in "$APP_DIR" "${DIRS[@]}" "$LOGS"; do
  mkdir -p "$d"
  chown -R "$U:$U" "$d"     # -R no sigue enlaces simbólicos
done
chmod 600 "$BACKEND/.env" "$BACKEND/.secret.key" 2>/dev/null || true
# Nginx (www-data) tiene que poder leer el frontend compilado
chmod o+rx "$APP_DIR" "$APP_DIR/frontend" 2>/dev/null || true
chmod -R o+rX "$APP_DIR/frontend/dist" 2>/dev/null || true
ok "Listo"

# ── 5. PM2 como quesito ───────────────────────────────────
paso "5. PM2 como $U"
"$PM2" delete "$APP" >/dev/null 2>&1 || true
"$PM2" save --force >/dev/null 2>&1 || true
as_u bash -c "cd '$APP_DIR' && pm2 start ecosystem.config.js --env production >/dev/null && pm2 save >/dev/null"
if "$PM2" startup systemd -u "$U" --hp "$HOME_U" >/dev/null 2>&1; then
  ok "Arranque automático: servicio pm2-$U"
else
  warn "No se pudo activar el arranque automático. Corre: pm2 startup systemd -u $U --hp $HOME_U"
fi

health || { as_u "$PM2" logs "$APP" --nostream --lines 30 || true; false; }
trap - ERR
ok "El panel responde"

RUN_AS=$(ps -o user= -p "$(as_u "$PM2" pid "$APP" | tail -1)" 2>/dev/null || true)
printf '\n\e[1;32m✅ Listo.\e[0m El panel ahora corre como "%s".\n' "${RUN_AS:-$U}"
echo "   • Para actualizar usa:   sudo bash $APP_DIR/deploy/actualizar.sh"
echo "   • Para ver los logs:     sudo -iu $U pm2 logs $APP"
echo "   • Para volver a root:    sudo bash $0 --deshacer"
