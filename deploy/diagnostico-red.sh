#!/usr/bin/env bash
# =========================================================
# Diagnóstico de red para Quesito Hosting (correr EN el servidor)
#   bash deploy/diagnostico-red.sh [subdominio]
# Ej: bash deploy/diagnostico-red.sh mi-server-survival
# Revisa: IP pública, CGNAT, puertos de Minecraft, firewall y DNS.
# =========================================================

DOMAIN="${MC_DOMAIN:-quesitohosting.shop}"
SUB="$1"
ok()   { printf '  \e[32m✔\e[0m %s\n' "$*"; }
warn() { printf '  \e[33m⚠\e[0m %s\n' "$*"; }
bad()  { printf '  \e[31m✘\e[0m %s\n' "$*"; }

echo "== 1. IP local del servidor"
LOCAL_IP=$(hostname -I 2>/dev/null | awk '{print $1}')
echo "  $LOCAL_IP  (reserva esta IP en el router por DHCP)"

echo "== 2. IP pública"
PUB_IP=$(curl -fsS --max-time 8 https://api.ipify.org || curl -fsS --max-time 8 https://ifconfig.me/ip)
if [ -n "$PUB_IP" ]; then ok "IP pública: $PUB_IP"; else bad "No se pudo obtener la IP pública (¿hay internet?)"; fi

echo "== 3. ¿Hay CGNAT? (saltos de red hacia internet)"
if command -v tracepath >/dev/null; then
  HOPS=$(tracepath -n -m 5 1.1.1.1 2>/dev/null | awk '{print $2}' | grep -E '^[0-9]+\.' | head -5)
elif command -v traceroute >/dev/null; then
  HOPS=$(traceroute -n -m 5 1.1.1.1 2>/dev/null | awk 'NR>1{print $2}' | head -5)
else
  HOPS=""; warn "Instala iputils-tracepath para esta prueba: apt install -y iputils-tracepath"
fi
if echo "$HOPS" | grep -qE '^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.'; then
  bad "Se detectó una IP 100.64.x–100.127.x en la ruta → hay CGNAT."
  echo "     Llama a Movistar y pide 'salir del CGNAT' o una IP pública."
elif [ -n "$HOPS" ]; then
  ok "No se ve CGNAT en los primeros saltos ($(echo $HOPS | tr '\n' ' '))"
  echo "     Confírmalo también: la IP WAN del router debe ser igual a $PUB_IP"
fi

echo "== 4. Servidores de Minecraft escuchando (25565–25600)"
LISTEN=$(ss -tlnH 2>/dev/null | awk '{print $4}' | grep -oE '[0-9]+$' | awk '$1>=25565 && $1<=25600' | sort -n | uniq | tr '\n' ' ')
if [ -n "$LISTEN" ]; then ok "Puertos en uso: $LISTEN"; else warn "Ningún servidor de Minecraft encendido ahora"; fi

echo "== 5. Firewall"
if command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q "Status: active"; then
  if ufw status | grep -q "25565:25600/tcp"; then ok "ufw permite 25565:25600/tcp"
  else bad "ufw activo pero sin regla para Minecraft → sudo ufw allow 25565:25600/tcp"; fi
else
  ok "ufw no está activo (nada que abrir)"
fi

if [ -n "$SUB" ]; then
  FQDN="$SUB.$DOMAIN"
  echo "== 6. DNS de $FQDN"
  if command -v dig >/dev/null; then
    A=$(dig +short A "$FQDN" @1.1.1.1 | tail -1)
    SRV=$(dig +short SRV "_minecraft._tcp.$FQDN" @1.1.1.1)
    if [ "$A" = "$PUB_IP" ]; then ok "A $FQDN → $A"
    elif [ -n "$A" ]; then bad "A $FQDN → $A (no coincide con $PUB_IP: ¿nube naranja activada o IP vieja?)"
    else bad "No existe el registro A de $FQDN"; fi
    if [ -n "$SRV" ]; then ok "SRV → $SRV"; else bad "No existe el registro SRV _minecraft._tcp.$FQDN"; fi
  else
    warn "Instala dnsutils para esta prueba: apt install -y dnsutils"
  fi
fi

echo
echo "Prueba final desde FUERA de tu casa (datos móviles) o en https://mcsrvstat.us"
