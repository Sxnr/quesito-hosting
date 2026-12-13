#!/usr/bin/env bash
# =========================================================
# RELAY ANTI-DDoS (en tu casa) — Quesito Hosting
# ---------------------------------------------------------
#   sudo bash deploy/seguridad/relay-casa.sh <IP_DEL_VPS> <LLAVE_DEL_VPS>
#
# Crea el túnel WireGuard hacia el VPS. Lo inicia tu casa (sale hacia
# afuera), así que NO necesitas abrir puertos en el router y funciona
# aunque tu proveedor use CGNAT.
# Solo las respuestas a jugadores vuelven por el túnel; el resto de tu
# internet (descargas, Discord, etc.) sigue saliendo normal.
# =========================================================
set -euo pipefail

VPS_IP="${1:-}"; VPS_PUB="${2:-}"
WG_PORT="${WG_PORT:-51820}"
HOME_WG=10.66.0.2

ok()   { printf '  \e[32m✔\e[0m %s\n' "$*"; }
die()  { printf '  \e[31m✘\e[0m %s\n' "$*"; exit 1; }

[[ $EUID -eq 0 ]] || die "Ejecútalo con sudo"
[[ "$VPS_IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "Uso: sudo bash $0 <IP_DEL_VPS> <LLAVE_DEL_VPS>"
[[ "$VPS_PUB" =~ ^[A-Za-z0-9+/]{43}=$ ]] || die "La llave del VPS no parece válida (44 caracteres, termina en =)"
command -v wg >/dev/null || { apt-get update -qq && apt-get install -y -qq wireguard-tools; }

umask 077
mkdir -p /etc/wireguard
[[ -f /etc/wireguard/casa.key ]] || wg genkey > /etc/wireguard/casa.key
HOME_PUB=$(wg pubkey < /etc/wireguard/casa.key)

cat > /etc/wireguard/wg0.conf <<EOF
# Generado por relay-casa.sh
[Interface]
Address = $HOME_WG/24
# No cambiar la ruta por defecto: solo lo que sale desde $HOME_WG usa el túnel
Table = off
PostUp = wg set %i private-key /etc/wireguard/casa.key
PostUp = ip rule add from $HOME_WG table 66 priority 66; ip route replace default dev %i table 66
PostDown = ip rule del from $HOME_WG table 66 priority 66; ip route flush table 66

[Peer]
# VPS relay
PublicKey = $VPS_PUB
Endpoint = $VPS_IP:$WG_PORT
AllowedIPs = 0.0.0.0/0
PersistentKeepalive = 25
EOF

# Respuestas que salen por otra interfaz no deben descartarse
cat > /etc/sysctl.d/91-quesito-wg.conf <<EOF
net.ipv4.conf.all.rp_filter = 2
net.ipv4.conf.default.rp_filter = 2
EOF
sysctl -q --system >/dev/null || true

systemctl enable -q wg-quick@wg0
systemctl restart wg-quick@wg0
ok "Túnel creado (wg0 $HOME_WG → $VPS_IP)"
echo
echo "  Llave de CASA (pégala en el VPS):"
echo
echo "    $HOME_PUB"
echo
echo "  En el VPS:  sudo HOME_PUBKEY=$HOME_PUB bash relay-vps.sh"
echo "  Después, aquí:"
echo "    1. EDGE_IP=$VPS_IP en backend/.env y reinicia el panel (pm2 restart all)"
echo "    2. sudo bash deploy/seguridad/firewall-casa.sh --relay"
echo "    3. Quita las redirecciones de puertos de juegos en tu router"
