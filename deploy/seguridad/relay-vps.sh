#!/usr/bin/env bash
# =========================================================
# RELAY ANTI-DDoS (en el VPS) — Quesito Hosting
# ---------------------------------------------------------
# El VPS (con protección DDoS del proveedor) recibe a los jugadores y
# reenvía el tráfico de juegos por un túnel WireGuard a tu casa.
# Tu IP de casa nunca se publica y tu router no abre ningún puerto.
#
#   Paso 1 (en el VPS):   sudo bash relay-vps.sh
#        → instala WireGuard y muestra la LLAVE DEL VPS
#   Paso 2 (en tu casa):  sudo bash relay-casa.sh <IP_DEL_VPS> <LLAVE_DEL_VPS>
#        → muestra la LLAVE DE CASA
#   Paso 3 (en el VPS):   sudo HOME_PUBKEY=<LLAVE_DE_CASA> bash relay-vps.sh
#        → conecta el túnel y activa el reenvío de puertos
#
# No se hace NAT de origen: los servidores ven la IP real de cada jugador
# (los baneos por IP y los registros siguen funcionando).
# =========================================================
set -euo pipefail

MC_PORTS="${MC_PORTS:-25565-25600}"
TR_PORTS="${TR_PORTS:-7777-7786}"
TS_VOICE="${TS_VOICE:-9987-9996}"
TS_FILES="${TS_FILES:-30033-30042}"
WG_PORT="${WG_PORT:-51820}"
SSH_PORT="${SSH_PORT:-22}"
NEW_PER_SEC="${NEW_PER_SEC:-10}"
MAX_CONN="${MAX_CONN:-20}"
VPS_WG=10.66.0.1
HOME_WG=10.66.0.2

ok()   { printf '  \e[32m✔\e[0m %s\n' "$*"; }
warn() { printf '  \e[33m⚠\e[0m %s\n' "$*"; }
die()  { printf '  \e[31m✘\e[0m %s\n' "$*"; exit 1; }

[[ $EUID -eq 0 ]] || die "Ejecútalo con sudo"
if ! command -v wg >/dev/null || ! command -v nft >/dev/null; then
  apt-get update -qq && apt-get install -y -qq wireguard-tools nftables
fi

umask 077
mkdir -p /etc/wireguard
[[ -f /etc/wireguard/vps.key ]] || wg genkey > /etc/wireguard/vps.key
VPS_PUB=$(wg pubkey < /etc/wireguard/vps.key)
WAN=$(ip -4 route show default | awk '{print $5; exit}')
[[ -n "$WAN" ]] || die "No encontré la interfaz de internet del VPS"

if [[ -z "${HOME_PUBKEY:-}" ]]; then
  echo
  echo "  Llave del VPS (cópiala para relay-casa.sh):"
  echo
  echo "    $VPS_PUB"
  echo
  echo "  IP pública del VPS: $(ip -4 addr show "$WAN" | awk '/inet /{sub(/\/.*/,"",$2); print $2; exit}')"
  echo "  Luego vuelve aquí con:  sudo HOME_PUBKEY=<llave de casa> bash $0"
  exit 0
fi
[[ "$HOME_PUBKEY" =~ ^[A-Za-z0-9+/]{43}=$ ]] || die "HOME_PUBKEY no parece una llave de WireGuard"

cat > /etc/wireguard/wg0.conf <<EOF
# Generado por relay-vps.sh
[Interface]
Address = $VPS_WG/24
ListenPort = $WG_PORT
PostUp = wg set %i private-key /etc/wireguard/vps.key

[Peer]
# Servidor de casa
PublicKey = $HOME_PUBKEY
AllowedIPs = $HOME_WG/32
EOF

cat > /etc/sysctl.d/90-quesito-relay.conf <<EOF
net.ipv4.ip_forward = 1
net.ipv4.tcp_syncookies = 1
net.ipv4.tcp_max_syn_backlog = 8192
net.ipv4.conf.all.rp_filter = 2
net.netfilter.nf_conntrack_max = 262144
EOF
modprobe nf_conntrack 2>/dev/null || true
sysctl -q --system >/dev/null || warn "Algún ajuste del kernel no se pudo aplicar"

SSH_EXTRA=""
CUR_IPS="$( { echo "${SSH_CLIENT:-}" | awk '{print $1}'; ss -Htn state established "( sport = :$SSH_PORT )" 2>/dev/null | awk '{print $4}' | sed -E 's/^\[?(::ffff:)?//; s/\]?:[0-9]+$//'; } | grep -E '^[0-9]+(\.[0-9]+){3}$' | sort -u || true)"
for ip in $CUR_IPS; do SSH_EXTRA+="    ip saddr $ip tcp dport $SSH_PORT accept"$'\n'; done

RULES=/etc/quesito/relay.nft
mkdir -p /etc/quesito
cat > "$RULES" <<EOF
# Generado por relay-vps.sh
table inet quesito_relay
delete table inet quesito_relay
table inet quesito_relay {
  set flood { type ipv4_addr; flags dynamic, timeout; timeout 10m; size 65535; }
  set rate4 { type ipv4_addr; flags dynamic, timeout; timeout 1m; size 65535; }
  set conn4 { type ipv4_addr; flags dynamic; size 65535; }
  set sshrate { type ipv4_addr; flags dynamic, timeout; timeout 1m; size 4096; }

  chain prerouting {
    type nat hook prerouting priority dstnat; policy accept;
    iifname "$WAN" tcp dport { $MC_PORTS, $TR_PORTS, $TS_FILES } dnat ip to $HOME_WG
    iifname "$WAN" udp dport { $TS_VOICE } dnat ip to $HOME_WG
  }

  chain input {
    type filter hook input priority filter; policy drop;
    ct state invalid drop
    ct state established,related accept
    iif "lo" accept
    ip protocol icmp icmp type { echo-request } limit rate 10/second accept
    ip protocol icmp icmp type { destination-unreachable, time-exceeded } accept
    meta l4proto ipv6-icmp accept
    udp dport $WG_PORT accept
$SSH_EXTRA
    tcp dport $SSH_PORT ct state new add @sshrate { ip saddr limit rate 6/minute burst 10 packets } accept
  }

  chain forward {
    type filter hook forward priority filter; policy drop;
    # MTU del túnel: evita cortes con paquetes grandes
    tcp flags syn tcp option maxseg size set rt mtu
    ct state invalid drop
    ct state established,related accept
    ip saddr @flood drop
    oifname "wg0" ip daddr $HOME_WG jump games
  }

  chain games {
    tcp flags & (syn | ack) == syn add @rate4 { ip saddr limit rate over $NEW_PER_SEC/second burst 20 packets } add @flood { ip saddr } drop
    tcp dport { $MC_PORTS, $TR_PORTS, $TS_FILES } ct state new add @conn4 { ip saddr ct count over $MAX_CONN } drop
    tcp dport { $MC_PORTS, $TR_PORTS, $TS_FILES } accept
    udp dport { $TS_VOICE } limit rate over 2000/second drop
    udp dport { $TS_VOICE } accept
  }
}
EOF
nft -c -f "$RULES" || die "Las reglas tienen un error; no se aplicó nada"

systemctl enable -q wg-quick@wg0
systemctl restart wg-quick@wg0
ok "Túnel WireGuard levantado (wg0 $VPS_WG)"

nft -f "$RULES"
( sleep 90; nft delete table inet quesito_relay 2>/dev/null; echo; echo "  ⚠ No confirmaste: reglas quitadas." ) &
ROLLBACK=$!
echo
echo "  Reglas aplicadas. Abre OTRA sesión SSH al VPS para comprobar que sigues entrando."
read -r -t 85 -p "  ¿Sigues teniendo acceso? Escribe 'si' para dejarlas: " ANS || true
if [[ "${ANS:-}" != "si" ]]; then
  wait $ROLLBACK 2>/dev/null || true
  die "No se confirmó: se quitaron las reglas."
fi
kill $ROLLBACK 2>/dev/null || true

cat > /etc/systemd/system/quesito-relay.service <<EOF
[Unit]
Description=Reenvío anti-DDoS de Quesito Hosting
After=network-pre.target
Wants=network-pre.target

[Service]
Type=oneshot
ExecStart=/usr/sbin/nft -f $RULES
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable -q quesito-relay
ok "Relay activo. Comprueba el túnel con:  wg show  (debe aparecer 'latest handshake')"
echo "  Ahora pon EDGE_IP=<IP del VPS> en backend/.env de tu casa y reinicia el panel."
