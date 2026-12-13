# shellcheck shell=bash
# =========================================================
# Encuentra Node, npm y PM2 aunque "sudo" haya limpiado el PATH
# (pasa siempre con nvm, que instala Node dentro de /root).
# Lo usan actualizar.sh y sin-root/migrar-a-usuario.sh:
#   . "$(dirname "$0")/node-env.sh"; find_node
# Deja NODE_DIR (carpeta bin de Node) y lo pone primero en el PATH.
# =========================================================

NODE_MIN="20.19.0"

_node_ok() { [ -n "${1:-}" ] && [ -x "$1/node" ]; }

find_node() {
  local cand="" pid exe h v
  # 1. El Node con el que ya corre PM2 (el que usa el panel hoy)
  for pid in $(pgrep -f 'PM2 v[0-9.]+: God Daemon' 2>/dev/null); do
    exe=$(readlink "/proc/$pid/exe" 2>/dev/null || true)
    if _node_ok "$(dirname "$exe")"; then cand=$(dirname "$exe"); break; fi
  done
  # 2. El que esté en el PATH
  if [ -z "$cand" ] && command -v node >/dev/null 2>&1; then cand=$(dirname "$(command -v node)"); fi
  # 3. nvm (de quien llamó a sudo o de root): la versión más nueva instalada
  if [ -z "$cand" ]; then
    for h in "$(getent passwd "${SUDO_USER:-root}" | cut -d: -f6)" /root; do
      v=$(ls -d "$h"/.nvm/versions/node/v*/bin 2>/dev/null | sort -V | tail -1)
      if _node_ok "$v"; then cand=$v; break; fi
    done
  fi
  # 4. Lugares típicos
  if [ -z "$cand" ]; then
    for v in /usr/local/bin /usr/bin /usr/local/lib/nodejs/*/bin /opt/node*/bin; do
      if _node_ok "$v"; then cand=$v; break; fi
    done
  fi
  _node_ok "$cand" || fail "No encontré Node.js. Instálalo (Node 22): https://nodejs.org/en/download (o con nvm) y vuelve a correr esto"
  NODE_DIR=$cand
  export PATH="$NODE_DIR:$PATH"
  v=$("$NODE_DIR/node" -v | tr -d v)
  if [ "$(printf '%s\n%s\n' "$NODE_MIN" "$v" | sort -V | head -1)" != "$NODE_MIN" ]; then
    fail "Node $v es muy viejo: el panel necesita $NODE_MIN o más nuevo (recomendado Node 22). Con nvm: nvm install 22 && nvm alias default 22 && npm i -g pm2"
  fi
  ok "Node $v ($NODE_DIR)"
}

# Si Node vive en una carpeta que el usuario $1 no puede leer (nvm en
# /root), se copia a /usr/local/lib/nodejs/<versión> con su npm y PM2,
# y se enlazan node/npm/npx/pm2 en /usr/local/bin si esos nombres están libres.
share_node() {
  local u=$1 v dest b
  if sudo -u "$u" test -x "$NODE_DIR/node" 2>/dev/null; then return 0; fi
  v=$("$NODE_DIR/node" -v)
  dest=/usr/local/lib/nodejs/$v
  if [ ! -x "$dest/bin/node" ]; then
    mkdir -p /usr/local/lib/nodejs
    cp -a "$(dirname "$NODE_DIR")" "$dest.tmp"
    chown -R root:root "$dest.tmp"
    chmod -R go+rX,go-w "$dest.tmp"
    mv "$dest.tmp" "$dest"
  fi
  NODE_DIR=$dest/bin
  export PATH="$NODE_DIR:$PATH"
  for b in node npm npx pm2; do
    [ -e "$NODE_DIR/$b" ] || continue
    if [ ! -e "/usr/local/bin/$b" ] || [[ "$(readlink "/usr/local/bin/$b")" == /usr/local/lib/nodejs/* ]]; then
      ln -sfn "$NODE_DIR/$b" "/usr/local/bin/$b"
    fi
  done
  ok "Node $v copiado a $dest (estaba en una carpeta que \"$u\" no puede leer)"
}
