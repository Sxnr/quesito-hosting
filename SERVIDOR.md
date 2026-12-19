# 🛠️ Puesta en marcha del servidor (casa nueva · Movistar)

Guía paso a paso para dejar Quesito Hosting funcionando con **IP pública**, de modo que los jugadores entren con
`mi-server-survival.quesitohosting.shop` sin escribir puerto.

```
Jugador ──► mi-server-survival.quesitohosting.shop
              │  DNS Cloudflare (nube GRIS):
              │    SRV _minecraft._tcp.mi-server-survival → mi-server-survival.quesitohosting.shop:25566
              │    A   mi-server-survival                 → IP pública de Movistar (la mantiene el DDNS)
              ▼
         Router Movistar  ── TCP 25565–25600 ──►  Servidor Debian (ej. 192.168.1.50) ──► instancia :25566

Panel web (dashboard.quesitohosting.shop) ──► sigue por Cloudflare Tunnel (no cambia)
```

> El orden importa: **1 → 2 → 3**. Si el paso 1 falla (CGNAT), Minecraft por dominio no funcionará hasta resolverlo con Movistar.

---

## 1. Router Movistar (10 min)

### 1.1 Confirmar IP pública (sin CGNAT)
1. Conecta el servidor por **cable** al router y enciéndelo.
2. Entra al router desde un navegador: `http://192.168.1.1` (la clave suele venir en la etiqueta del router).
3. Busca **IP WAN / IP de Internet** y anótala.
4. En el servidor ejecuta: `curl https://api.ipify.org`
5. Compara:
   - **Son iguales** → tienes IP pública ✅, sigue.
   - **La WAN empieza por** `100.64.`–`100.127.`, `10.`, `172.16.`–`172.31.` o `192.168.` → hay **CGNAT** ❌.
     Llama a Movistar y pide *"salir del CGNAT"* o *"IP pública"*. No necesitas IP fija: el panel trae DDNS.

### 1.2 IP local fija para el servidor
El DHCP del router Movistar reparte `192.168.1.81`–`192.168.1.198`, así que el servidor usa **`192.168.1.50`** (fuera del rango).
Se fija en el propio Debian con NetworkManager (`enp6s0` es la tarjeta de red del servidor):
```bash
C=$(nmcli -g GENERAL.CONNECTION device show enp6s0) && nmcli con mod "$C" ipv4.method manual ipv4.addresses 192.168.1.50/24 ipv4.gateway 192.168.1.1 ipv4.dns "1.1.1.1 8.8.8.8" && nmcli con up "$C"
```
> Por SSH esto corta la conexión: vuelve a entrar con `ssh root@192.168.1.50`.

### 1.3 Abrir los puertos de Minecraft
En el router Movistar: **Menú → Puertos** (no necesita la clave de administrador):

| Nombre | Protocolo | Puerto externo | Puerto interno | IP destino |
|---|---|---|---|---|
| minecraft | TCP | `25565:25600` | `25565` | 192.168.1.50 |
| terraria | TCP | `7777:7786` | `7777` | 192.168.1.50 |
| teamspeak-voz | UDP | `9987:9996` | `9987` | 192.168.1.50 |
| teamspeak-archivos | TCP | `30033:30042` | `30033` | 192.168.1.50 |

> **No** abras el 80, el 443 ni el 22: el panel entra por Cloudflare Tunnel y no los necesita.

### 1.4 Qué se puede mostrar y qué no

Esta guía y el repositorio son **públicos**. Esto es lo que puede aparecer en ellos (o en capturas, Discord, etc.) sin riesgo:

| Dato | ¿Se puede mostrar? | Por qué |
|---|---|---|
| IP local `192.168.1.x` (servidor `.50`, router `.1`) | ✅ Sí | Es privada: solo existe dentro de tu casa y desde internet no lleva a ningún lado. Millones de casas usan las mismas. |
| Puertos de juegos (`25565–25600`, `7777–7786`, `9987–9996`, `30033–30042`) | ✅ Sí | Son los que usan los jugadores para entrar; cualquiera los ve igual con el registro SRV o escaneando. Lo que protege es el firewall (§3) y tener solo esos abiertos. |
| Dominios (`quesitohosting.shop`, `dashboard.…`, subdominios de juegos) | ✅ Sí | Son la dirección pública que compartes. El panel además exige usuario, contraseña y 2FA. |
| Nombre de la tarjeta de red (`enp6s0`), rutas como `/opt/completo-hosting` | ✅ Sí | No sirven para entrar a nada. |
| **IP pública de tu casa** (la de `curl https://api.ipify.org`) | ❌ No | Con ella pueden atacar directo tu conexión (DDoS) o escanear tu router. No la escribas en el repo, issues ni capturas; usa siempre el dominio. |
| Puertos 22 (SSH), 80/443, 3001 (backend), 5432 (PostgreSQL) | ⚠️ Mostrarlos da igual, **abrirlos no** | No deben estar redirigidos en el router: el panel entra por Cloudflare Tunnel y SSH solo se usa dentro de la casa. |
| Tokens y claves (`.env`, Cloudflare, Discord, CurseForge, `JWT_SECRET`) | ❌ Nunca | Con ellos se controla el panel o tu dominio. Si se filtra uno, **revócalo y crea otro**. |
| Zone ID de Cloudflare, dirección MAC (`POWER_WOL_MAC`) | 🟡 Mejor no | Solos no permiten entrar, pero no hay motivo para publicarlos. |

> Ojo: los subdominios de juegos en modo directo (registro **A**, nube gris) **sí** muestran tu IP pública a quien
> haga una consulta DNS; es inevitable para que los jugadores conecten. Si quieres que nadie la vea, usa el
> **relay con VPS** (§9) o **TCPShield** (§11.5c) para ese servidor.

---

## 2. Cloudflare (5 min)

1. **Token de API:** Cloudflare → *My Profile* → *API Tokens* → *Create Token* → plantilla **"Edit zone DNS"** →
   *Zone Resources*: `quesitohosting.shop` → crear y copiar el token.
2. **Zone ID:** Cloudflare → `quesitohosting.shop` → *Overview* → columna derecha → **Zone ID**.
3. Si en el pasado se crearon registros de prueba de Minecraft (CNAME a `cfargotunnel.com`), no hace falta borrarlos a mano:
   al volver a publicar el subdominio el panel los reemplaza por el registro A correcto.

> El túnel del **panel web** (`dashboard.quesitohosting.shop` → `http://localhost:80`) se queda tal cual.

---

## 3. Servidor Debian 12

### 3.1 Paquetes del sistema (si es una instalación nueva)
```bash
sudo apt update && sudo apt install -y git curl nginx postgresql build-essential python3 dnsutils iputils-tracepath ufw
```
```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt install -y nodejs && sudo npm i -g pm2
```
Java 21 (Minecraft 1.20.5 o superior lo necesita; Debian 12 solo trae Java 17):
```bash
sudo apt install -y wget apt-transport-https gpg && wget -qO - https://packages.adoptium.net/artifactory/api/gpg/key/public | sudo gpg --dearmor -o /usr/share/keyrings/adoptium.gpg && echo "deb [signed-by=/usr/share/keyrings/adoptium.gpg] https://packages.adoptium.net/artifactory/deb bookworm main" | sudo tee /etc/apt/sources.list.d/adoptium.list && sudo apt update && sudo apt install -y temurin-21-jre
```

### 3.2 Que el servidor nunca se suspenda
Debian con escritorio (GNOME) **suspende el equipo solo** a los minutos sin uso: el panel da error 522 y Minecraft se cae.
```bash
systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target
```

### 3.2b Firewall
Solo si usas `ufw` (si no está activo, sáltalo):
```bash
sudo ufw allow OpenSSH && sudo ufw allow 25565:25600/tcp && sudo ufw allow 7777:7786/tcp && sudo ufw enable
```

### 3.3 Código
El proyecto vive en `/opt/completo-hosting` (es la ruta que usan PM2 y Nginx). Si ya estaba instalado:
```bash
cd /opt/completo-hosting && git pull origin main
# (una vez instalado, para actualizar usa: sudo bash deploy/actualizar.sh)
```
Si es una instalación nueva:
```bash
sudo git clone https://github.com/Sxnr/quesito-hosting.git /opt/completo-hosting
```

### 3.4 Variables de entorno (`backend/.env`)
Parte de `backend/.env.example`. Lo **nuevo / obligatorio** es:

```env
NODE_ENV=production
JWT_SECRET=          # obligatorio: genera uno con  openssl rand -hex 48

# Red de Minecraft
MC_DOMAIN=quesitohosting.shop
MC_NETWORK_MODE=public_ip
MC_PORT_SCAN_LIMIT=36          # 25565–25600, igual que en el router
PUBLIC_IP=                     # vacío = se detecta sola (IP dinámica)
MC_DDNS_INTERVAL_MIN=5
CLOUDFLARE_API_TOKEN=<token del paso 2>
CLOUDFLARE_ZONE_ID=<zone id del paso 2>
```

> Si ya tenías un `.env` con `CLOUDFLARE_TUNNEL=...` para Minecraft, puedes dejarlo: con `MC_NETWORK_MODE=public_ip` se ignora.
> El backend **no arranca** en producción si `JWT_SECRET` falta o tiene menos de 32 caracteres (es a propósito).

### 3.5 Instalar, migrar la base de datos y compilar
```bash
cd /opt/completo-hosting/backend && npm ci && npm run migrate && npm run build
```
`npm run migrate` es seguro sobre una base de datos que ya existe: los archivos son idempotentes y cada uno se aplica una sola vez.

Si es una instalación nueva, crea tu usuario admin (la contraseña se muestra **una vez**):
```bash
npm run create-admin -- tu_usuario
```

Frontend:
```bash
cd /opt/completo-hosting/frontend && npm ci && npm run build
```

> **Respalda `backend/.secret.key`** (se crea sola en el primer arranque): con ella se cifran las
> contraseñas de bases de datos y de TeamSpeak. Si la pierdes, esas contraseñas hay que regenerarlas.
> Se necesita **Node 20 o más nuevo** (`node -v`).

### 3.6 Nginx
```bash
sudo cp /opt/completo-hosting/nginx.conf /etc/nginx/sites-available/quesitohosting && sudo ln -sf /etc/nginx/sites-available/quesitohosting /etc/nginx/sites-enabled/quesitohosting
```
```bash
sudo nginx -t && sudo systemctl reload nginx
```
> Si `nginx -t` reclama *"duplicate map $connection_upgrade"*, ya tienes ese `map` en otro archivo: borra el bloque `map` del principio de `quesitohosting`.

### 3.7 PM2
```bash
cd /opt/completo-hosting && pm2 start ecosystem.config.js --env production && pm2 save && pm2 startup
```
Si ya estaba corriendo:
```bash
pm2 restart completo-hosting-backend
```
Revisa el log: no debe aparecer ninguna línea `DDNS:` con error (cuando la IP cambia verás `DDNS: N registro(s) actualizados`):
```bash
pm2 logs completo-hosting-backend --lines 50
```

---

## 4. Prueba final

1. Diagnóstico automático en el servidor:
   ```bash
   bash /opt/completo-hosting/deploy/diagnostico-red.sh
   ```
2. Entra al panel en **https://dashboard.quesitohosting.shop** → **Minecraft → crear servidor → iniciarlo → pestaña "Red y Dominio"** → escribe `mi-server-survival` → *Generar IP de conexión*.
3. Vuelve a correr el diagnóstico con el subdominio (revisa el A y el SRV):
   ```bash
   bash /opt/completo-hosting/deploy/diagnostico-red.sh mi-server-survival
   ```
4. Desde **fuera de la casa** (datos móviles) entra en Minecraft a `mi-server-survival.quesitohosting.shop`
   o pruébalo en <https://mcsrvstat.us>.
   > Desde dentro de la misma red de la casa a veces no conecta por dominio (el router no hace *NAT loopback*).
   > Eso no es un fallo del servidor: dentro de la casa usa `192.168.1.50:25566`.

---

## 5. Modpacks (Forge, NeoForge, Fabric…)

**Importar:** copia la carpeta del servidor (con `mods/`, `config/` y el jar, o `libraries/`, o solo el instalador de Forge/NeoForge) a `/mc/<nombre>` por SFTP o scp. Luego, en el panel: **Minecraft → Importar modpack → Desde carpeta del servidor**. El panel la **mueve** a la carpeta de servidores (o la copia, si marcas la opción), le asigna un puerto libre y detecta cómo arrancarla. Si solo trae el instalador, se instala solo al primer arranque; mira el progreso en la consola.

Para packs chicos (<100 MB) también sirve **Subir .zip**. Por el túnel de Cloudflare no se pueden subir archivos más grandes.

**Java:** cada versión de Minecraft necesita la suya, y el panel elige sola la adecuada entre las que haya en `/usr/lib/jvm`:

| Minecraft | Java |
|---|---|
| 1.20.5 o más nuevo | 21 |
| 1.18 – 1.20.4 | 17 (sirve 21) |
| 1.17 | 16 (sirve 17) |
| 1.16 o más antiguo | 8 (exacto) |

Debian 12 trae Java 17 (`apt install openjdk-17-jre-headless`). Java 21 y Java 8 se instalan desde el repositorio de Adoptium (Temurin):

```bash
apt install -y wget apt-transport-https gpg
wget -qO - https://packages.adoptium.net/artifactory/api/gpg/key/public | gpg --dearmor -o /etc/apt/trusted.gpg.d/adoptium.gpg
echo "deb https://packages.adoptium.net/artifactory/deb bookworm main" > /etc/apt/sources.list.d/adoptium.list
apt update && apt install -y temurin-21-jre temurin-8-jre
```

Para ver qué Java tiene cada servidor, o fijar uno a mano, entra al servidor → **Configuración → Java**.

**Backups y tareas:** en cada servidor, la pestaña **Backups** crea copias `.tar.gz` (del mundo o del servidor completo) en `/opt/completo-hosting/minecraft/minecraft-backups/<id>/` y permite descargarlas o restaurarlas. Para cambiar la carpeta, usa `MC_BACKUPS_DIR`. En la pestaña **Tareas** se programan backups diarios (conservando los N últimos), reinicios con aviso en el chat, encendidos, apagados y comandos. Los horarios usan `MC_TIMEZONE` (por defecto `America/Santiago`). Ojo con el disco: un modpack grande puede ocupar varios GB por backup.

**Plugins y mods:** pestaña **Plugins/Mods** de cada servidor: busca en Modrinth (y Hangar en Paper/Purpur), instala con dependencias, avisa de actualizaciones y quita. Se aplican al reiniciar.

**Jugadores de Bedrock (celular, consolas, Windows):** en la misma pestaña, tarjeta *Jugadores de Bedrock → Activar*. Instala Geyser + Floodgate (y ViaVersion si hace falta) para Paper, Purpur, Spigot, Fabric y NeoForge; Forge no tiene Geyser. Entran con la misma dirección y **el mismo puerto, pero en UDP**: en el router abre ese puerto también como **UDP** (no solo TCP). Con Floodgate no necesitan cuenta de Java. Reinicia el servidor tras activarlo.

**¿Pueden entrar desde afuera?** En la pestaña **Info**, *Probar conexión* revisa que el servidor esté encendido, que el puerto escuche, que el dominio apunte a tu IP (A y SRV) y una prueba real desde internet (mcsrvstat.us). Cada paso que falla dice cómo arreglarlo. Ahí mismo está la gráfica de **Rendimiento** (TPS, RAM y CPU cada minuto, últimas 24 h; Fabric y Vanilla no tienen TPS).

---

## 6. Terraria

- En el panel: **Terraria → + Nuevo servidor**. Elige *Vanilla* (servidor oficial) o *TShock* (con plugins y permisos).
  El panel descarga el servidor, lo instala y el mundo se genera al primer arranque (1–3 min).
- Puertos: `7777`–`7786` (uno por servidor). Tienen que estar abiertos en el router (ver 1.3).
- Para entrar: Terraria → *Multijugador* → *Unirse por IP* → `subdominio.quesitohosting.shop` (o la IP pública) y el puerto.
  Terraria no usa registros SRV, así que **siempre hay que poner el puerto**.
- **TShock** suele ir unas semanas atrás de la última versión de Terraria: los jugadores necesitan exactamente la versión de Terraria que indica el panel.
- Mundos: en la pestaña *Mundos* se descargan los `.wld` o se sube uno de un solo jugador
  (en Windows: `Documentos\My Games\Terraria\Worlds`).
- **Backups y Tareas**: igual que en Minecraft. Los backups quedan en `terraria/backups/<id>/` (o `TERRARIA_BACKUPS_DIR`);
  con el servidor encendido primero se manda `save`. Las tareas pueden hacer backups diarios (con cuántos conservar),
  reinicios con aviso en el chat, encender/apagar o mandar un comando.
- **Plugins de TShock**: pestaña *Plugins* (solo en servidores TShock). Sube un `.dll` (o un `.zip` que lo traiga) o escribe
  el repositorio de GitHub del plugin (`dueño/repo`) y se instala la última versión publicada. Se guardan en
  `<servidor>/plugins/` y se copian a `ServerPlugins` al encender, así que no se pierden al *Reinstalar*.
  Instala solo plugins en los que confíes: corren con acceso total al servidor.

## 6.1 TeamSpeak

- En el panel: **TeamSpeak → + Nuevo servidor** (nombre, slots, contraseña y bienvenida). Se descarga TeamSpeak 3
  (se comprueba la huella oficial del archivo) y queda listo en segundos. Necesita `bzip2` (`apt install bzip2`, suele venir).
- Puertos: voz **UDP** `9987`–`9996` y archivos **TCP** `30033`–`30042` (uno de cada por servidor). Ábrelos en el router
  (ver 1.3) o, con el relay anti-DDoS (§9), ya van incluidos.
- Para entrar: cliente de TeamSpeak → *Conexiones → Conectar* → `subdominio.quesitohosting.shop` (si el puerto no es 9987,
  agrega `:puerto`). El botón **Conectarme** del panel abre el cliente directo.
- **Llave de administrador**: pestaña *Administración → Mostrar*. En el cliente: *Permisos → Usar llave de privilegio*.
  Sirve una vez; se pueden crear más.
- En *Canales* se ve quién está conectado y en qué canal, se expulsa/banea y se crean o borran canales.
  Ajustes como nombre, slots o contraseña se aplican al instante si está encendido.
- El acceso de administración (ServerQuery) solo escucha en `127.0.0.1` con una contraseña que genera el panel:
  no se abre a internet. En la consola los secretos que imprime TeamSpeak aparecen tapados.
- **Licencia**: sin licencia, TeamSpeak permite 1 servidor virtual de hasta 32 slots por proceso, para uso no comercial.
  Si algún día lo vendes como servicio, necesitas la licencia de proveedor (ATHP) de TeamSpeak.
- **Backups y Tareas**: pestañas *Backups* y *Tareas*, igual que en Minecraft. Guardan `ts3server.sqlitedb` (canales,
  grupos, permisos, usuarios registrados, baneos) y sus llaves; el *Completo* suma los archivos subidos (iconos, avatares).
  Se pueden hacer con el servidor encendido (además se guarda un snapshot por ServerQuery); para **restaurar** hay que
  apagarlo. Quedan en `teamspeak/backups/<id>/` (o `TEAMSPEAK_BACKUPS_DIR`). Los avisos de reinicio llegan como mensaje
  a todos los conectados.

## 7. Landing pública y dominio raíz

`https://quesitohosting.shop/` muestra la página de presentación y el panel queda en `/panel` (siempre con usuario y contraseña).
Hoy el dominio raíz apunta al parking de Namecheap. Para que muestre la landing:

1. **Cloudflare → Zero Trust → Networks → Tunnels →** tu túnel → *Public Hostname* → **Add a public hostname**:
   *Subdomain* vacío, *Domain* `quesitohosting.shop`, *Service* `HTTP` → `localhost:80`.
   (Cloudflare crea solo el CNAME del dominio raíz al túnel.)
2. Si aparece un error de registro existente, borra antes en **DNS → Records** los registros `A`/`CNAME` de `quesitohosting.shop` (los del parking), **no** los de los subdominios de Minecraft/Terraria.
3. Nginx ya acepta `quesitohosting.shop` en `server_name`, así que no hay que tocarlo.

> En la landing solo aparecen los servidores marcados con **"Mostrar en la página pública"** (en Ajustes de cada servidor).

## 8. Avisos en Discord

En **Monitoreo → Alertas**:
- **Webhook de Discord**: alertas de CPU/RAM/disco/temperatura y servidores caídos.
- **Avisos de cambios**: cada vez que actualizas el panel (`git reset` + `pm2 restart`), unos 10 s después de arrancar
  llega un embed por cada commit nuevo con la lista de mejoras. También se avisan los cambios hechos desde el panel
  (servidores creados/borrados, permisos, usuarios, energía…) con el nombre de quien los hizo.
  Se puede usar otro webhook para mandarlos a un canal aparte (p. ej. `#novedades`).
- **Auto-reinicio**: en la configuración de cada servidor (Minecraft o Terraria) marca *Encenderlo solo si se cae*.
  Si el proceso muere sin que nadie lo apague, el panel lo vuelve a encender a los 10 s; si se cae más de 3 veces
  en 10 min lo deja apagado y manda una alerta (ajustable con `AUTO_RESTART_*` en `backend/.env`).
- Las firmas de los commits y los valores de contraseñas o variables de entorno nunca se envían.

## 9. Seguridad y anti-DDoS

Si das la IP de tu casa a los jugadores, cualquiera puede atacarla y tumbar **todo tu internet**
(no solo el servidor). El router de casa no puede defenderse de eso. La solución es que los jugadores
**nunca vean tu IP**: se conectan a un VPS con protección DDoS y este reenvía el tráfico a tu casa
por un túnel cifrado (WireGuard).

```
Jugadores ──► VPS (protección DDoS, IP pública) ══ túnel WireGuard ══► tu casa (IP oculta)
```

- Los jugadores ven su IP real en los servidores (baneos y registros siguen funcionando).
- Tu router **no abre ningún puerto**: el túnel lo inicia tu casa hacia afuera (funciona incluso con CGNAT).
- El resto de tu internet (descargas, Discord, juegos) sigue saliendo normal, no por el VPS.
- En **Ajustes → Seguridad** el panel muestra una nota de 0 a 100 y qué falta (relay, DNS que filtran tu IP,
  firewall, fail2ban, SSH…).

### 9.1 Paso 0 — Firewall de casa (hazlo ya, aunque aún no tengas VPS)
```bash
sudo bash deploy/seguridad/firewall-casa.sh
```
Cierra todo menos SSH/panel desde la red local y los puertos de juegos, con límite de conexiones por IP
(quien abre conexiones en ráfaga queda bloqueado 10 min), ajustes contra SYN flood y fail2ban para SSH.
Te pide confirmar con `si`: abre **otra** sesión SSH antes y comprueba que entras. Si no confirmas en 90 s,
las reglas se quitan solas. Esto frena abusos pequeños, pero **no** un DDoS de verdad: para eso es el relay.

### 9.2 Elegir un VPS con protección DDoS
Que esté cerca de Chile (si no, sube el ping). Opciones a revisar (confirma precio y disponibilidad,
cambian seguido):
- **Oracle Cloud** (capa gratuita) con región en **Santiago** o **São Paulo**: gratis, protección básica.
- **Vultr Santiago** u **OVHcloud** (protección DDoS incluida, OVH en São Paulo/EE.UU.).
- Proveedores de “game hosting VPS” con anti-DDoS para juegos en Latinoamérica.
Basta el plan más chico (1 vCPU, 1 GB RAM): solo reenvía tráfico. Fíjate en el ancho de banda incluido.
Debian 12 o Ubuntu en el VPS.

> Alternativa solo para Minecraft Java: **TCPShield** (gratis), pero sus nodos están lejos de Chile
> (más ping) y no sirve para Terraria ni TeamSpeak.

### 9.3 Conectar el relay
1. En el **VPS** (copia el archivo `deploy/seguridad/relay-vps.sh`):
   ```bash
   sudo bash relay-vps.sh
   ```
   Muestra la **llave del VPS** y su IP.
2. En **tu servidor de casa**:
   ```bash
   sudo bash deploy/seguridad/relay-casa.sh IP_DEL_VPS LLAVE_DEL_VPS
   ```
   Muestra la **llave de casa**.
3. De vuelta en el **VPS**:
   ```bash
   sudo HOME_PUBKEY=LLAVE_DE_CASA bash relay-vps.sh
   ```
   Confirma con `si` (igual que el firewall). `wg show` debe mostrar *latest handshake*.
4. En casa, en `backend/.env` pon `EDGE_IP=IP_DEL_VPS` y reinicia: `pm2 restart all`.
   Al arrancar, el panel apunta **todos** los registros DNS de juegos al VPS.
5. Firewall en modo relay (los juegos ya solo entran por el túnel):
   ```bash
   sudo bash deploy/seguridad/firewall-casa.sh --relay
   ```
6. **Borra las redirecciones de puertos** de juegos del router (sección 1.3). Ya no hacen falta.
7. Revisa **Ajustes → Seguridad → Revisar ahora**: debe decir que el relay está activo y que ningún DNS
   apunta a tu casa.

> Si en algún momento ya publicaste tu IP de casa, cambia de IP: apaga el router Movistar unos minutos
> (con IP dinámica suele cambiar) y después de activar el relay nadie verá la nueva.

### 9.4 Panel sin root

Por defecto el panel corre como **root**: si un plugin de Minecraft, un bot o el propio panel tuviera un fallo,
quien lo aproveche tendría el equipo entero. Este script lo pasa al usuario `quesito`, que no puede hacer nada de
administrador salvo lo justo (recargar Nginx, crear sitios web, apagar el equipo, reiniciar los servicios de la lista)
a través de un programa con órdenes fijas (`/usr/local/sbin/quesito-helper`):
```bash
sudo bash /opt/completo-hosting/deploy/sin-root/migrar-a-usuario.sh
```
Te muestra qué carpetas le va a pasar a `quesito` y pide confirmación. Los servidores se apagan un momento.
Si algo falla, deja todo como estaba. Después:

- Para **actualizar** usa siempre `sudo bash /opt/completo-hosting/deploy/actualizar.sh` (no `git pull` a mano como root).
- Los logs: `sudo -iu quesito pm2 logs completo-hosting-backend`.
- Para volver atrás: `sudo bash /opt/completo-hosting/deploy/sin-root/migrar-a-usuario.sh --deshacer`.

## 10. Estabilidad

### 10.1 Reinicios y actualizaciones sin perder nada
Cuando el panel se reinicia (actualización, `pm2 restart`, apagar el equipo desde el panel) primero le pide
a cada servidor que guarde y se apague (Minecraft `stop`, Terraria `exit`/`off`, TeamSpeak y bases de datos),
espera hasta 45 s, y al volver **prende solo los que estaban encendidos**. Los que habías apagado a mano siguen apagados.

### 10.2 Registros guardados
Todo lo que sale en la consola de cada servidor y bot se guarda en `/opt/completo-hosting/logs/` (10 MB por archivo,
se conservan 5). Bájalo con el botón **Descargar** de cada consola.

### 10.3 Que te avisen si el servidor se cae
Un servidor apagado no puede avisar que se apagó: lo tiene que notar alguien de afuera.

1. Crea una cuenta gratis en **healthchecks.io** → *Add Check* → período **5 minutos**, gracia **10 minutos**.
2. Copia la URL de ping (`https://hc-ping.com/...`) en `backend/.env`:
   ```
   HEARTBEAT_URL=https://hc-ping.com/tu-codigo
   ```
3. En healthchecks.io → *Integrations* agrega dónde quieres el aviso (correo, Discord, Telegram…).
4. Reinicia el panel. En **Ajustes → Seguridad** aparece en verde.

Opcional, para revisar también que la página responda desde internet: en **UptimeRobot** crea un monitor HTTP(s) a
`https://dashboard.quesitohosting.shop/api/health` cada 5 minutos.

### 10.4 Backups en otro disco (opcional)
Los backups de Minecraft, Terraria, TeamSpeak y bots se guardan en el mismo disco que los servidores. Si ese disco
muere, se pierden los dos. Con un segundo disco (o un pendrive grande) el panel guarda una copia de cada backup:

1. Conecta el disco y busca su UUID con `lsblk -f`. Móntalo siempre en el mismo lugar agregando a `/etc/fstab`
   (con `nofail` el equipo arranca igual si el disco no está):
   ```
   UUID=<el-uuid>  /mnt/respaldo  ext4  defaults,nofail  0  2
   ```
   ```bash
   sudo mkdir -p /mnt/respaldo && sudo mount -a
   sudo mkdir -p /mnt/respaldo/quesito && sudo chown quesito:quesito /mnt/respaldo/quesito
   ```
2. En `backend/.env`:
   ```
   BACKUP_MIRROR_DIR=/mnt/respaldo/quesito
   ```
3. `sudo quesito reiniciar`. Al arrancar copia los backups que ya tenías; desde ahí cada backup nuevo se copia solo.

La retención es la misma: si una tarea conserva los 7 últimos, en el otro disco también quedan 7. Si el archivo
original se pierde, **Restaurar** y **Descargar** usan la copia. La pestaña **Backups** muestra el espacio libre del
otro disco y avisa si no está montado o si por error apunta al mismo disco.

## 11. Funciones extra del panel

### 11.1 Enrutador de Minecraft por dominio (un solo puerto)
Minecraft → **Enrutador por dominio** (solo admin). Eliges un puerto (ej. 25565), lo abres en el router de
casa y todos los servidores con dominio publicado entran por ahí: el panel lee el dominio que escribió el
jugador y lo manda al servidor correcto. Los registros SRV se actualizan solos.
- El puerto del enrutador no puede ser el de un servidor: si eliges 25565, cambia antes el `server-port` del servidor que lo usa.
- Los servidores ven a los jugadores como `127.0.0.1` (los baneos por IP no sirven; por nombre sí).

### 11.2 HTTPS para los sitios (Let's Encrypt)
Web Hosting → **Activar HTTPS** en un sitio publicado. Necesita:
- que el dominio apunte a tu IP de casa, y
- los puertos **80 y 443 TCP** abiertos en el router hacia el servidor (y en ufw si lo usas: `sudo ufw allow 80,443/tcp`).

El certificado se renueva solo (temporizador de certbot). Opcional: `LETSENCRYPT_EMAIL=` en `backend/.env` para avisos.

### 11.3 Adminer (ver y editar bases de datos)
Una vez:
```bash
sudo bash /opt/completo-hosting/deploy/adminer/instalar.sh
```
Después: Bases de datos → **Adminer** en una base encendida. Se abre ya conectado a esa base; nadie puede
entrar a `/adminer/` sin pasar por el panel.

### 11.4 Auto-deploy de bots desde GitHub
Bot (creado desde un repositorio) → Configuración → **Auto-deploy desde GitHub** → Activar. Copia la
*Payload URL* y el *Secret* en GitHub (Settings → Webhooks → Add webhook, `application/json`, solo *push*).
Cada push a la rama elegida hace git pull → npm install → build → reinicio.

### 11.5 Bots desde plantilla y bots en Python
Bots → **+ Nuevo Bot** → Origen: *Empezar con una plantilla* (discord.js, discord.py o mineflayer).
Pega el `DISCORD_TOKEN` (o los datos del servidor de Minecraft) y listo. Para los bots en Python
el panel crea un entorno `.venv` propio; en Debian hace falta una vez:

```bash
sudo apt install -y python3-venv
```

Los bots ya **no** reciben las variables del panel (base de datos, JWT…): solo las de su propio `.env`.

### 11.5b Backups y tareas de los bots
Cada bot tiene las pestañas **Backups** y **Tareas**, igual que los servidores. El backup guarda el código, los datos y
el `.env` (sin `node_modules` ni `.venv`, que se reinstalan solos); el "completo" suma el historial de git. Las tareas
pueden hacer backups diarios (con cuántos conservar), reiniciar, encender o apagar el bot. Quedan en
`<BOTS_DIR>/.backups/<id>/` (o `BOTS_BACKUPS_DIR`) y también se copian al otro disco si configuraste el §10.4.

### 11.5c TCPShield (protección anti-DDoS gratis para Minecraft Java)
Alternativa más simple que el relay del §9 para un servidor en particular: los jugadores entran por TCPShield y tu IP
de casa no aparece en el DNS. El ping puede subir un poco porque el tráfico pasa por sus servidores.

1. Publica un dominio para el servidor (pestaña **Red y Dominio**).
2. En la misma pestaña, tarjeta **TCPShield**: sigue los pasos. En tcpshield.com agregas el dominio y, en
   *Backend Sets*, el origen que muestra el panel (`IP:puerto`).
3. Pega en el panel el destino del CNAME que te da TCPShield y pulsa **Activar**: el panel cambia solo el DNS
   (borra el registro A y el SRV y crea el CNAME). El DDNS deja de tocar ese dominio.
4. Pulsa **Instalar plugin** (Paper/Purpur/Spigot: plugin oficial; Fabric/Forge/NeoForge: mod de la comunidad) y
   reinicia el servidor. Así se ve la IP real de cada jugador y nadie puede entrar saltándose TCPShield.

**Quitar** vuelve al modo directo (registro A + SRV a tu IP).

### 11.6 Comando `quesito`
`actualizar.sh` lo instala en `/usr/local/bin`. Lo más útil:

```bash
sudo quesito estado
```

```bash
sudo quesito logs 100
```

```bash
sudo quesito admin tu_usuario
```

`sudo quesito respaldo-db` guarda una copia de la base de datos en `/var/backups/quesito` (se quedan las 10 últimas).

### 11.7 Documentación de la API
Con `API_DOCS=1` en `backend/.env` (y `sudo quesito reiniciar`) se abre Swagger en `/api/docs`.
Déjalo en `0` si no la estás usando: muestra todas las rutas del panel.

### 11.8 Instalar en un equipo nuevo (Debian 12)
En un Debian 12 limpio, un solo script deja todo listo (Nginx, PostgreSQL, Java 21, Node 22, usuario `quesito`):

```bash
curl -fsSL https://raw.githubusercontent.com/Sxnr/quesito-hosting/main/deploy/install.sh -o install.sh
```

```bash
sudo bash install.sh --dominio dashboard.quesitohosting.shop
```

Muestra la contraseña del admin una sola vez al final. Se puede volver a correr si algo falla a mitad.

## 🧯 Problemas comunes

| Síntoma | Causa probable | Solución |
|---|---|---|
| Panel con error **522** y el log de `cloudflared` con reconexiones | El servidor se suspendió | Paso 3.2 (`systemctl mask sleep.target ...`) |
| Perdiste el celular con el 2FA y no tienes códigos de recuperación | — | En el servidor: `cd /opt/completo-hosting/backend && npm run reset-2fa -- tu_usuario` |
| El panel no levanta, log dice `PANEL_SECRET_KEY` o `.secret.key` | Clave de cifrado dañada | Restaura `backend/.secret.key` desde tu respaldo |
| Crear un sitio web dice *"El panel no tiene permiso para esta acción"* | Falta la regla de sudo del usuario `quesito` | Vuelve a correr `deploy/sin-root/migrar-a-usuario.sh` |
| El panel no levanta, log dice `JWT_SECRET falta o es inseguro` | `.env` sin secreto | `openssl rand -hex 48` y pegarlo en `JWT_SECRET` |
| "No se pudo detectar la IP pública" | Sin internet o servicios bloqueados | Revisar conexión o fijar `PUBLIC_IP=` |
| El dominio resuelve, pero Minecraft da *timeout* desde fuera | Puertos no abiertos o CGNAT | Revisar paso 1.3 y correr el diagnóstico (sección 3) |
| `dig` del subdominio devuelve IPs de Cloudflare (104.x / 172.67.x) | Registro con **nube naranja** | Cloudflare → DNS → poner el registro en **DNS only** (gris) |
| Funciona y al día siguiente no | Movistar cambió la IP | El DDNS lo corrige en ≤5 min; revisa `pm2 logs` por errores de DDNS |
| "Can't connect" solo desde la casa | Router sin NAT loopback | Normal: usa la IP local dentro de casa |
| La consola en vivo de los bots no conecta | `nginx.conf` antiguo | Repetir el paso 3.6 |
