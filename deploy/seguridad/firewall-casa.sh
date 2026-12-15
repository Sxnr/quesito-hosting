#!/usr/bin/env bash
# =========================================================
# FIREWALL DEL SERVIDOR DE CASA — Quesito Hosting
# ---------------------------------------------------------
#   sudo bash deploy/seguridad/firewall-casa.sh            (modo directo)
#   sudo bash deploy/seguridad/firewall-casa.sh --relay    (con relay VPS)
#
# Qué hace:
#   1. nftables (tabla "quesito"): todo cerrado salvo
#        - SSH y panel solo desde la red local (con límite de intentos)
#        - puertos de juegos (Minecraft, Terraria, TeamSpeak)
#            directo: desde internet   ·   --relay: SOLO por el túnel wg0
#        - límite de conexiones nuevas y simultáneas por IP (anti-flood)
#   2. Ajustes del kernel contra SYN flood y paquetes falsos
#   3. fail2ban para SSH
#   4. (opcional) SSH solo con llave, si ya tienes una configurada
#
# Variables opcionales: WEB_PUBLIC=1 (abre 80/443 a internet), LAN="…",
#   NEW_PER_SEC / MAX_CONN (límites por IP), MC_PORTS, TR_PORTS, TS_VOICE…
#
# SEGURIDAD: aplica las reglas y espera tu confirmación. Si en 90 s no
# respondes (p. ej. te quedaste sin SSH), las reglas se quitan solas.
# =========================================================
set -euo pipefail

MODE="directo"
[[ "${1:-}" == "--relay" ]] && MODE="relay"

# Puertos (deben coincidir con backend/.env)
MC_PORTS="${MC_PORTS:-25565-25600}"        # Minecraft Java (TCP)
TR_PORTS="${TR_PORTS:-7777-7786}"          # Terraria (TCP)
TS_VOICE="${TS_VOICE:-9987-9996}"          # TeamSpeak voz (UDP)
TS_FILES="${TS_FILES:-30033-30042}"        # TeamSpeak archivos (TCP)
LAN="${LAN:-10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16}"
# Límites por IP (anti-flood). Un jugador normal abre 1-3 conexiones.
NEW_PER_SEC="${NEW_PER_SEC:-10}"           # conexiones nuevas por segundo
MAX_CONN="${MAX_CONN:-20}"                 # conexiones abiertas a la vez

ok()   { printf '  \e[32m✔\e[0m %s\n' "$*"; }
warn() { printf '  \e[33m⚠\e[0m %s\n' "$*"; }
die()  { printf '  \e[31m✘\e[0m %s\n' "$*"; exit 1; }

[[ $EUID -eq 0 ]] || die "Ejecútalo con sudo"
command -v nft >/dev/null || { apt-get update -qq || true; apt-get install -y -qq nftables; }

if [[ "$MODE" == "relay" ]]; then
  ip link show wg0 >/dev/null 2>&1 || die "No existe wg0: primero corre relay-casa.sh"
  GAMES_FROM='iifname "wg0"'
  echo "== Modo RELAY: los juegos solo se aceptan por el túnel (wg0)."
else
  GAMES_FROM=''
  echo "== Modo DIRECTO: los juegos se aceptan desde internet (con límites por IP)."
fi

# No dejar fuera la sesión SSH actual si viene de fuera de la red local
SSH_EXTRA=""
# IPs de las sesiones SSH abiertas ahora (sudo borra $SSH_CLIENT, así que
# también se leen las conexiones activas al puerto 22)
CUR_IPS="$( { echo "${SSH_CLIENT:-}" | awk '{print $1}'; ss -Htn state established '( sport = :22 )' 2>/dev/null | awk '{print $4}' | sed -E 's/^\[?(::ffff:)?//; s/\]?:[0-9]+$//'; } | grep -E '^[0-9]+(\.[0-9]+){3}$' | sort -u || true)"
for ip in $CUR_IPS; do
  [[ "$ip" =~ ^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|127\.) ]] && continue
  SSH_EXTRA+="    ip saddr $ip tcp dport 22 accept"$'\n'
  warn "Hay una sesión SSH desde fuera de la red local ($ip): se permite SSH desde esa IP."
done
# Sitios web publicados directo por el puerto 80/443 (no por el túnel)
WEB_RULE=""
[[ "${WEB_PUBLIC:-0}" == "1" ]] && WEB_RULE="    tcp dport { 80, 443 } accept"

RULES=/etc/quesito/firewall.nft
mkdir -p /etc/quesito
cat > "$RULES" <<EOF
# Generado por deploy/seguridad/firewall-casa.sh (modo $MODE)
table inet quesito
delete table inet quesito
table inet quesito {
  set lan4 { type ipv4_addr; flags interval; elements = { $LAN } }
  # IPs castigadas 10 min por abrir conexiones en ráfaga
  set flood { type ipv4_addr; flags dynamic, timeout; timeout 10m; size 65535; }
  set rate4 { type ipv4_addr; flags dynamic, timeout; timeout 1m; size 65535; }
  set conn4 { type ipv4_addr; flags dynamic; size 65535; }
  set sshrate { type ipv4_addr; flags dynamic, timeout; timeout 1m; size 4096; }

  chain input {
    type filter hook input priority filter - 5; policy drop;
    ct state invalid drop
    ct state established,related accept
    iif "lo" accept
    ip saddr @flood drop

    # Diagnóstico y IPv6 básico
    ip protocol icmp icmp type { echo-request } limit rate 10/second accept
    ip protocol icmp icmp type { destination-unreachable, time-exceeded } accept
    meta l4proto ipv6-icmp accept

    # SSH y panel solo desde la red local (y la IP desde la que corriste esto)
    ip saddr @lan4 tcp dport 22 ct state new add @sshrate { ip saddr limit rate 6/minute burst 10 packets } accept
$SSH_EXTRA
    ip saddr @lan4 tcp dport { 80, 443 } accept
$WEB_RULE

    # Juegos
    $GAMES_FROM jump games
  }

  chain games {
    # Ráfaga de conexiones nuevas desde una IP → castigo 10 min
    tcp flags & (syn | ack) == syn add @rate4 { ip saddr limit rate over $NEW_PER_SEC/second burst $((NEW_PER_SEC * 2)) packets } add @flood { ip saddr } drop
    # Demasiadas conexiones abiertas a la vez desde una IP
    tcp dport { $MC_PORTS, $TR_PORTS, $TS_FILES } ct state new add @conn4 { ip saddr ct count over $MAX_CONN } drop

    tcp dport { $MC_PORTS, $TR_PORTS, $TS_FILES } accept
    udp dport { $TS_VOICE } limit rate over 2000/second drop
    udp dport { $TS_VOICE } accept
  }
}
EOF

nft -c -f "$RULES" || die "Las reglas tienen un error (no se aplicó nada)"

# Ajustes del kernel
cat > /etc/sysctl.d/90-quesito.conf <<'EOF'
# Quesito Hosting — protección básica de red
net.ipv4.tcp_syncookies = 1
net.ipv4.tcp_max_syn_backlog = 4096
net.ipv4.tcp_synack_retries = 3
net.ipv4.conf.all.rp_filter = 2
net.ipv4.conf.default.rp_filter = 2
net.ipv4.conf.all.accept_redirects = 0
net.ipv4.conf.all.send_redirects = 0
net.ipv4.conf.all.accept_source_route = 0
net.ipv4.icmp_echo_ignore_broadcasts = 1
net.ipv4.icmp_ignore_bogus_error_responses = 1
net.netfilter.nf_conntrack_max = 262144
EOF
modprobe nf_conntrack 2>/dev/null || true
sysctl -q --system >/dev/null || warn "Algún ajuste del kernel no se pudo aplicar"
ok "Ajustes del kernel aplicados"

# Aplicar con vuelta atrás automática
nft -f "$RULES"
( sleep 90; nft delete table inet quesito 2>/dev/null; echo; echo "  ⚠ No confirmaste: firewall quitado." ) &
ROLLBACK=$!
echo
echo "  Reglas aplicadas. Abre OTRA sesión SSH para comprobar que sigues entrando."
read -r -t 85 -p "  ¿Sigues teniendo acceso? Escribe 'si' para dejarlas: " ANS || true
if [[ "${ANS:-}" != "si" ]]; then
  wait $ROLLBACK 2>/dev/null || true
  die "No se confirmó: se quitaron las reglas."
fi
kill $ROLLBACK 2>/dev/null || true
ok "Firewall confirmado"

# Cargar al arrancar el equipo
cat > /etc/systemd/system/quesito-firewall.service <<EOF
[Unit]
Description=Firewall de Quesito Hosting
After=network-pre.target
Before=network-online.target
Wants=network-pre.target

[Service]
Type=oneshot
ExecStart=/usr/sbin/nft -f $RULES
ExecStop=/usr/sbin/nft delete table inet quesito
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable -q quesito-firewall
ok "Se cargará solo al encender el servidor"

# Otro firewall (ufw/iptables) también filtra: un "drop" en cualquiera gana,
# así que hay que abrir los mismos rangos ahí o los puertos nuevos no llegan.
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q "Status: active"; then
  for r in "${MC_PORTS/-/:}/tcp" "${TR_PORTS/-/:}/tcp" "${TS_FILES/-/:}/tcp" "${TS_VOICE/-/:}/udp"; do
    ufw allow "$r" >/dev/null
  done
  ok "ufw: abiertos los mismos rangos de juegos"
  if [[ "${WEB_PUBLIC:-0}" == "1" ]]; then
    ufw allow 80,443/tcp >/dev/null
    ok "ufw: abiertos 80 y 443 (sitios web)"
  fi
elif iptables -S INPUT 2>/dev/null | grep -qE '^-P INPUT DROP|-j (DROP|REJECT)$'; then
  warn "Hay reglas iptables que bloquean la entrada: los rangos de juegos deben abrirse también ahí."
fi

# fail2ban
if ! command -v fail2ban-client >/dev/null; then apt-get update -qq || true; apt-get install -y -qq fail2ban >/dev/null; fi
mkdir -p /etc/fail2ban/jail.d
cat > /etc/fail2ban/jail.d/quesito.conf <<'EOF'
[sshd]
enabled  = true
backend  = systemd
maxretry = 5
findtime = 10m
bantime  = 1h
EOF
systemctl enable -q --now fail2ban && systemctl restart fail2ban && ok "fail2ban activo para SSH"

# SSH solo con llave (solo si ya hay llaves, para no dejarte fuera)
KEYS=$(find /root/.ssh /home/*/.ssh -name authorized_keys -size +0 2>/dev/null | head -1 || true)
if [[ -n "$KEYS" ]]; then
  read -r -p "  Tienes llaves SSH configuradas. ¿Desactivar el acceso con contraseña? (si/no): " K || true
  if [[ "${K:-}" == "si" ]]; then
    cat > /etc/ssh/sshd_config.d/90-quesito.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
MaxAuthTries 3
EOF
    sshd -t && systemctl reload ssh && ok "SSH solo con llave"
  fi
else
  warn "No hay llaves SSH: se mantiene el acceso con contraseña (fail2ban lo protege)."
fi

echo
if [[ "$MODE" == "relay" ]]; then
  echo "  Listo. Ya puedes BORRAR en el router las reglas de puertos (25565-25600, 7777-7786…):"
  echo "  los jugadores entran por el VPS y tu IP de casa no recibe nada desde internet."
else
  echo "  Listo. Recuerda: en modo directo tu IP de casa sigue siendo pública."
  echo "  Para ocultarla de verdad usa el relay: ver SERVIDOR.md §9."
fi
