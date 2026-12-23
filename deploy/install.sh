#!/usr/bin/env bash
# =========================================================
# Instalación desde cero en Debian 12 (bookworm)
#   curl -fsSL https://raw.githubusercontent.com/Sxnr/quesito-hosting/main/deploy/install.sh -o install.sh
#   sudo bash install.sh [--dominio panel.midominio.com] [--admin usuario]
# ---------------------------------------------------------
#  1. Paquetes: Nginx, PostgreSQL, Java 21, Python, Git…
#  2. Node.js 22 y PM2
#  3. Código en /opt/completo-hosting (lo clona si no está)
#  4. Usuario "quesito" (el panel nunca corre como root)
#  5. Base de datos con contraseña aleatoria y .env
#  6. Compila backend y frontend, migra y crea el admin
#  7. Nginx, quesito-helper y sudo limitado
#  8. Arranca con PM2 (y al prender el equipo)
# Se puede correr de nuevo: lo que ya está hecho se respeta
# (no pisa el .env ni la base de datos existentes).
# =========================================================
set -Eeuo pipefail

APP_DIR=/opt/completo-hosting
BACKEND=$APP_DIR/backend
REPO_URL=https://github.com/Sxnr/quesito-hosting.git
U=quesito
HOME_U=/home/$U
APP=completo-hosting-backend
LOGS=/var/log/completo-hosting
HELPER=/usr/local/sbin/quesito-helper
SUDOERS=/etc/sudoers.d/quesito
CONF=/etc/quesito/helper.conf
DB_NAME=quesito_hosting
NODE_MAJOR=22

DOMINIO=""
ADMIN_USER="admin"
while [ $# -gt 0 ]; do
  case "$1" in
    --dominio) DOMINIO="${2:-}"; shift 2 ;;
    --admin)   ADMIN_USER="${2:-admin}"; shift 2 ;;
    -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
    *) echo "Opción desconocida: $1"; exit 1 ;;
  esac
done

paso() { printf '\n\e[1;36m== %s\e[0m\n' "$*"; }
ok()   { printf '  \e[32m✔\e[0m %s\n' "$*"; }
warn() { printf '  \e[33m⚠\e[0m %s\n' "$*"; }
fail() { printf '  \e[31m✘ %s\e[0m\n' "$*"; exit 1; }
trap 'fail "Falló en la línea $LINENO. Puedes volver a correr el script: retoma donde quedó."' ERR

[ "$(id -u)" -eq 0 ] || fail "Ejecuta como root: sudo bash $0"
. /etc/os-release
[ "${ID:-}" = debian ] || warn "Pensado para Debian 12; detecté ${PRETTY_NAME:-otro sistema}. Sigo de todas formas."
[ "${VERSION_ID:-}" = 12 ] || [ "${ID:-}" != debian ] || warn "Pensado para Debian 12; tienes Debian ${VERSION_ID:-?}."
if [ -n "$DOMINIO" ] && ! [[ "$DOMINIO" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]]; then
  fail "Dominio no válido: $DOMINIO"
fi
[[ "$ADMIN_USER" =~ ^[A-Za-z0-9_.-]{3,32}$ ]] || fail "Usuario admin no válido: $ADMIN_USER"
export DEBIAN_FRONTEND=noninteractive

# ── 1. Paquetes ───────────────────────────────────────────
paso "1. Paquetes del sistema"
apt-get update -qq || warn "apt-get update tuvo errores (revisa /etc/apt/sources.list.d). Sigo igual."
apt-get install -y -qq ca-certificates curl gnupg git sudo openssl nginx postgresql \
  python3 python3-venv python3-pip unzip tar build-essential smartmontools >/dev/null
ok "Nginx, PostgreSQL, Python, Git y herramientas"

# Java 21 (Minecraft 1.20.5+). Debian 12 solo trae 17: se usa el repositorio de Adoptium.
if ! java -version 2>&1 | grep -qE 'version "(2[1-9]|[3-9][0-9])'; then
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://packages.adoptium.net/artifactory/api/gpg/key/public \
    | gpg --dearmor --yes -o /etc/apt/keyrings/adoptium.gpg
  echo "deb [signed-by=/etc/apt/keyrings/adoptium.gpg] https://packages.adoptium.net/artifactory/deb ${VERSION_CODENAME:-bookworm} main" \
    > /etc/apt/sources.list.d/adoptium.list
  apt-get update -qq
  apt-get install -y -qq temurin-21-jre >/dev/null
fi
ok "Java: $(java -version 2>&1 | head -1)"

# ── 2. Node.js y PM2 ──────────────────────────────────────
paso "2. Node.js $NODE_MAJOR y PM2"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
    | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_$NODE_MAJOR.x nodistro main" \
    > /etc/apt/sources.list.d/nodesource.list
  apt-get update -qq
  apt-get install -y -qq nodejs >/dev/null
fi
command -v pm2 >/dev/null || npm install -g pm2 --silent >/dev/null
ok "Node $(node -v) · PM2 $(pm2 -v 2>/dev/null | tail -1)"

# ── 3. Código ─────────────────────────────────────────────
paso "3. Código del panel"
if [ -d "$APP_DIR/.git" ]; then
  ok "Ya está en $APP_DIR (para actualizar usa deploy/actualizar.sh)"
elif [ -e "$APP_DIR" ] && [ -n "$(ls -A "$APP_DIR" 2>/dev/null)" ]; then
  fail "$APP_DIR existe y no es el repositorio. Muévelo antes de instalar."
else
  git clone -q "$REPO_URL" "$APP_DIR"
  ok "Clonado en $APP_DIR"
fi

# ── 4. Usuario ────────────────────────────────────────────
paso "4. Usuario $U"
if id "$U" >/dev/null 2>&1; then
  ok "Ya existía"
else
  useradd --create-home --home-dir "$HOME_U" --shell /bin/bash --comment "Quesito Hosting" "$U"
  passwd -l "$U" >/dev/null
  ok "Creado (sin contraseña: solo se entra con sudo -iu $U)"
fi
as_u() { sudo -u "$U" -H env PATH="/usr/local/bin:/usr/bin:/bin" "$@"; }

# ── 5. Base de datos y .env ───────────────────────────────
paso "5. Base de datos y configuración"
systemctl enable --now postgresql >/dev/null 2>&1
ENV_FILE=$BACKEND/.env
if [ -f "$ENV_FILE" ]; then
  ok ".env ya existe: no se toca"
else
  DB_PASS=$(openssl rand -hex 24)
  if sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='$U'" | grep -q 1; then
    sudo -u postgres psql -q -c "ALTER ROLE \"$U\" WITH LOGIN PASSWORD '$DB_PASS'"
  else
    sudo -u postgres psql -q -c "CREATE ROLE \"$U\" WITH LOGIN PASSWORD '$DB_PASS'"
  fi
  sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'" | grep -q 1 \
    || sudo -u postgres psql -q -c "CREATE DATABASE $DB_NAME OWNER \"$U\""
  ok "Base de datos $DB_NAME (dueño $U)"

  cp "$BACKEND/.env.example" "$ENV_FILE"
  set_env() {  # set_env CLAVE VALOR → reemplaza o agrega
    if grep -qE "^$1=" "$ENV_FILE"; then sed -i "s#^$1=.*#$1=$2#" "$ENV_FILE"
    else printf '%s=%s\n' "$1" "$2" >> "$ENV_FILE"; fi
  }
  set_env NODE_ENV production
  set_env HOST 127.0.0.1
  set_env PORT 3001
  set_env DB_HOST localhost
  set_env DB_PORT 5432
  set_env DB_NAME "$DB_NAME"
  set_env DB_USER "$U"
  set_env DB_PASSWORD "$DB_PASS"
  set_env JWT_SECRET "$(openssl rand -hex 48)"
  [ -n "$DOMINIO" ] && set_env MC_DOMAIN "${DOMINIO#*.}"
  chmod 600 "$ENV_FILE"
  ok ".env creado (claves aleatorias; no se muestran)"
fi

mkdir -p "$LOGS"
chown -R "$U:$U" "$APP_DIR" "$LOGS"
chmod 600 "$ENV_FILE"

# ── 6. Compilar ───────────────────────────────────────────
paso "6. Backend y frontend"
as_u bash -c "cd '$BACKEND' && npm ci --no-audit --no-fund --loglevel=error && npm run -s migrate && npm run -s build"
ok "Backend compilado y base de datos migrada"
as_u bash -c "cd '$APP_DIR/frontend' && npm ci --no-audit --no-fund --loglevel=error && npm run -s build >/dev/null"
chmod o+rx "$APP_DIR" "$APP_DIR/frontend"
chmod -R o+rX "$APP_DIR/frontend/dist"
ok "Frontend compilado"

# Carpetas de datos (según el .env) para el usuario del panel
as_u bash -c "cd '$BACKEND' && node dist/config/dataDirs.js" | while read -r d; do
  case "$d" in /|/bin|/boot|/etc|/home|/opt|/root|/usr|/var) continue ;; esac
  mkdir -p "$d" && chown "$U:$U" "$d"
done

ADMIN_PASS_LINE=""
DB_IN_ENV=$(sed -nE 's#^DB_NAME=(.*)#\1#p' "$ENV_FILE")
ADMINS=$(sudo -u postgres psql -d "${DB_IN_ENV:-$DB_NAME}" -tAc "SELECT count(*) FROM users WHERE role='admin'" 2>/dev/null || echo 0)
if [ "${ADMINS:-0}" = 0 ]; then
  ADMIN_PASS_LINE=$(as_u bash -c "cd '$BACKEND' && npm run -s create-admin -- '$ADMIN_USER'" | grep -E 'Contraseña' || true)
  ok "Admin \"$ADMIN_USER\" creado"
else
  ok "Ya hay un admin: no se crea otro"
fi

# ── 7. Nginx, helper y sudo ───────────────────────────────
paso "7. Nginx y permisos"
SITE=/etc/nginx/sites-available/quesito
cp "$APP_DIR/nginx.conf" "$SITE"
if [ -n "$DOMINIO" ]; then
  sed -i "s#^\(\s*server_name\) .*;#\1 $DOMINIO;#" "$SITE"
else
  sed -i "s#^\(\s*server_name\) .*;#\1 _;#" "$SITE"
fi
# El socket de PHP (Adminer) depende de la versión instalada
PHP_SOCK=$(ls /run/php/php*-fpm.sock 2>/dev/null | head -1 || true)
[ -n "$PHP_SOCK" ] && sed -i "s#unix:/run/php/php[0-9.]*-fpm.sock#unix:$PHP_SOCK#" "$SITE"
ln -sf "$SITE" /etc/nginx/sites-enabled/quesito
rm -f /etc/nginx/sites-enabled/default
nginx -t >/dev/null 2>&1 || { nginx -t; fail "La configuración de Nginx no es válida"; }
systemctl enable --now nginx >/dev/null 2>&1
systemctl reload nginx
ok "Nginx sirviendo el panel${DOMINIO:+ en $DOMINIO}"

install -o root -g root -m 0755 "$APP_DIR/deploy/sin-root/quesito-helper" "$HELPER"
WEB_DIR=$(as_u bash -c "cd '$BACKEND' && node -e \"require('dotenv/config');console.log(require('path').resolve(require('./dist/config/webhosting').WEB_MODULE_CONFIG.baseDir))\"")
mkdir -p /etc/quesito "$WEB_DIR"
chown "$U:$U" "$WEB_DIR"
printf '# Lo lee %s (dueño root). Los sitios web solo pueden apuntar dentro de WEB_DIR.\nWEB_DIR=%s\n' "$HELPER" "$WEB_DIR" > "$CONF.tmp"
install -o root -g root -m 0644 "$CONF.tmp" "$CONF" && rm -f "$CONF.tmp"
echo "$U ALL=(root) NOPASSWD: $HELPER" > "$SUDOERS.tmp"
chmod 0440 "$SUDOERS.tmp"
visudo -cqf "$SUDOERS.tmp" || { rm -f "$SUDOERS.tmp"; fail "La regla de sudo no es válida"; }
mv "$SUDOERS.tmp" "$SUDOERS"
ok "quesito-helper instalado; $U solo puede ejecutar ese programa como root"

# CLI "quesito" para el día a día
[ -f "$APP_DIR/deploy/quesito" ] && install -o root -g root -m 0755 "$APP_DIR/deploy/quesito" /usr/local/bin/quesito \
  && ok "Comando quesito instalado (prueba: quesito estado)"

# ── 8. Arrancar ───────────────────────────────────────────
paso "8. Arrancar el panel"
as_u bash -c "cd '$APP_DIR' && (pm2 describe $APP >/dev/null 2>&1 && pm2 restart $APP --update-env || pm2 start ecosystem.config.js --env production) >/dev/null && pm2 save >/dev/null"
pm2 startup systemd -u "$U" --hp "$HOME_U" >/dev/null 2>&1 \
  && ok "Arranca solo al prender el equipo (servicio pm2-$U)" \
  || warn "No se pudo activar el arranque automático: pm2 startup systemd -u $U --hp $HOME_U"
for _ in $(seq 1 30); do curl -fsS http://127.0.0.1:3001/health >/dev/null 2>&1 && break; sleep 1; done
curl -fsS http://127.0.0.1:3001/health >/dev/null 2>&1 \
  || { as_u pm2 logs "$APP" --nostream --lines 30 || true; fail "El backend no responde (logs arriba)"; }
ok "El panel responde"

trap - ERR
IP=$(hostname -I | awk '{print $1}')
printf '\n\e[1;32m✅ Instalado.\e[0m Entra a http://%s\n' "${DOMINIO:-$IP}"
if [ -n "$ADMIN_PASS_LINE" ]; then
  echo "  ── Usuario admin (GUARDA ESTA CONTRASEÑA, no se vuelve a mostrar) ──"
  echo "    Usuario:    $ADMIN_USER"
  echo "  $ADMIN_PASS_LINE"
fi
echo
echo "  Siguientes pasos (opcionales):"
echo "   • Dominio y DNS automáticos: CLOUDFLARE_API_TOKEN y CLOUDFLARE_ZONE_ID en $ENV_FILE → quesito reiniciar"
echo "   • Firewall y puertos de juegos:  sudo bash $APP_DIR/deploy/seguridad/firewall-casa.sh"
echo "   • Adminer (bases de datos):      sudo bash $APP_DIR/deploy/adminer/instalar.sh"
echo "   • Actualizar más adelante:       sudo quesito actualizar"
