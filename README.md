<div align="center">

<img src="docs/readme/banner.svg" alt="Quesito Hosting — panel self-hosted con su gato Quesi-Cat" width="100%">

<br>

<a href="https://github.com/Sxnr/quesito-hosting/actions"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Sxnr/quesito-hosting/ci.yml?branch=main&style=for-the-badge&label=CI&labelColor=1a1208&color=ff9f1c"></a>
<img alt="Debian 12" src="https://img.shields.io/badge/Debian-12-ff9f1c?style=for-the-badge&logo=debian&logoColor=white&labelColor=1a1208">
<img alt="Node.js 22" src="https://img.shields.io/badge/Node.js-22-ffd23f?style=for-the-badge&logo=nodedotjs&logoColor=white&labelColor=1a1208">
<img alt="Sin Docker" src="https://img.shields.io/badge/Docker-no%20hace%20falta-ff9f1c?style=for-the-badge&logo=docker&logoColor=white&labelColor=1a1208">
<img alt="Licencia MIT" src="https://img.shields.io/badge/licencia-MIT-ffd23f?style=for-the-badge&labelColor=1a1208">

<br><br>

<img src="docs/readme/modules.svg" alt="Minecraft, Terraria, TeamSpeak, bots, web y bases de datos" width="720">

**[🌐 quesitohosting.shop](https://quesitohosting.shop)** ·
**[🛠️ Guía del servidor](SERVIDOR.md)** ·
**[🗺️ Roadmap](ROADMAP.md)** ·
**[🚀 Instalar](#-instalación-en-un-servidor-nuevo)**

</div>

<img src="docs/readme/divider.svg" width="100%" alt="">

## 🐱 ¿Qué es Quesito Hosting?

<img align="right" src="frontend/src/assets/quesicat/idle-1.webp" width="150" alt="Quesi-Cat sentado, tranquilo">

Un **panel web para tu propio servidor** con el que manejas servidores de juegos, bots, sitios y bases de datos
sin tocar la terminal. Todo corre **nativo en Debian**, sin Docker: cada servidor es un proceso real y sus archivos
viven en tu disco.

La mascota es **Quesi-Cat**, dibujado a partir de **Quesito**, el gato de la casa. Vive en la barra lateral, cambia
según la sección donde estés y se pone en alerta cuando algo se cae.

> [!TIP]
> ¿Primera vez? Salta a [**Instalación**](#-instalación-en-un-servidor-nuevo): un solo script deja todo funcionando.

<br clear="right">

<img src="docs/readme/divider.svg" width="100%" alt="">

## ✨ Qué incluye

<table>
<tr>
<td width="50%" valign="top">

<img src="frontend/src/assets/quesicat/minecraft.webp" width="72" align="left" alt="Quesi-Cat con un pico">

### ⛏️ Minecraft

<br clear="left">

- Vanilla, Paper, Purpur, Fabric, Forge, NeoForge y Quilt
- **Buscar e instalar modpacks** de Modrinth y CurseForge en un clic
- Plugins y mods de Modrinth y Hangar (con dependencias y huella verificada)
- Dominio propio sin puerto (`survival.tudominio.com`) + **enrutador por dominio**
- **Bedrock** con Geyser + Floodgate · **TCPShield** opcional anti-DDoS
- Consola en vivo, archivos, gráficas de TPS/RAM y "Probar conexión"

</td>
<td width="50%" valign="top">

<img src="frontend/src/assets/quesicat/terraria.webp" width="72" align="left" alt="Quesi-Cat con una espada">

### 🌳 Terraria

<br clear="left">

- Servidores **Vanilla** y **TShock**
- Subir y bajar mundos, contraseña y dominio propio
- Plugins de TShock desde un `.dll`, un `.zip` o un repo de GitHub
- Backups y tareas programadas, auto-reinicio si se cae

</td>
</tr>
<tr>
<td width="50%" valign="top">

<img src="frontend/src/assets/quesicat/headset.webp" width="72" align="left" alt="Quesi-Cat con audífonos">

### 🎧 TeamSpeak 3

<br clear="left">

- Crear servidores de voz y verlos en vivo (canales y usuarios)
- Expulsar, banear, crear canales y la llave de admin
- Backups programados con restauración

</td>
<td width="50%" valign="top">

<img src="frontend/src/assets/quesicat/bot.webp" width="72" align="left" alt="Quesi-Cat con una antena">

### 🤖 Bots 24/7

<br clear="left">

- **Node.js y Python**, desde Git (también una carpeta dentro de un repo), subida o plantilla
- Subir un `.env` completo en vez de escribir cada variable
- Auto-deploy con **webhook de GitHub**, consola y archivos
- Supervisor con auto-reinicio y protección contra bucles de caídas
- **Backups y tareas programadas** por bot

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🌐 Web Hosting

- Sitios estáticos y **PHP** (pool de PHP-FPM por sitio)
- **HTTPS con Let's Encrypt** en un botón y renovación automática
- Subdominios automáticos y administrador de archivos

</td>
<td width="50%" valign="top">

### 🗄️ Bases de datos

- **PostgreSQL, MariaDB y MySQL** como procesos nativos
- **Adminer** integrado (entra sin escribir la contraseña)
- Backups programados y contraseñas cifradas

</td>
</tr>
</table>

<details>
<summary><b>📈 Y además, para todo el panel…</b></summary>

<br>

| | |
|---|---|
| **Monitoreo** | CPU, RAM, red, discos y temperatura en vivo, con 30 días de historial |
| **Alertas** | A Discord (webhook en Monitoreo → Alertas) cuando algo se cae o el equipo se calienta, y Quesi-Cat se pone en alerta |
| **Backups en otro disco** | Copia automática de todos los backups a un segundo disco (`BACKUP_MIRROR_DIR`) |
| **Energía** | Wake-on-LAN y apagado del equipo desde el panel |
| **Usuarios "amigo"** | Acceso solo a sus servidores con nivel Ver / Operar / Gestionar / Archivos |
| **Seguridad** | 2FA (TOTP), auditoría de cada acción, rate limit, Helmet + CSP, panel sin root |
| **Terminal** | Comando `quesito` (estado, logs, reiniciar, actualizar, respaldo de la base…) |
| **API** | Documentada con Swagger en `/api/docs` (con `API_DOCS=1`) |
| **Landing pública** | Página de inicio con los servidores públicos; el panel queda en `/panel` |

</details>

<img src="docs/readme/divider.svg" width="100%" alt="">

## 🏗️ Cómo funciona

```mermaid
flowchart LR
    J([🎮 Jugadores]) -->|dominio + SRV| R{{Router de casa<br/>25565–25600}}
    U([🧑‍💻 Tú en el navegador]) -->|HTTPS| CF[(Cloudflare<br/>Tunnel)]
    CF --> N[Nginx]
    N -->|/panel| FE[Frontend<br/>React + Vite]
    N -->|/api y WebSocket| BE[Backend<br/>Fastify]
    BE --> PG[(PostgreSQL)]
    BE --> MC[⛏️ Minecraft]
    BE --> TR[🌳 Terraria]
    BE --> TS[🎧 TeamSpeak]
    BE --> BOT[🤖 Bots]
    BE --> WEB[🌐 Sitios PHP]
    BE --> DB[🗄️ Bases de datos]
    BE -.->|DNS y DDNS| CFAPI[(API de Cloudflare)]
    R --> MC
    R --> TR
    style BE fill:#ff9f1c,stroke:#b45309,color:#1a1208
    style FE fill:#ffd23f,stroke:#b45309,color:#1a1208
```

- El **panel** entra por Cloudflare Tunnel (nube naranja, HTTPS).
- Los **juegos** van directo a tu IP pública con registros `A` + `SRV` sin proxy. El panel los crea solo y el **DDNS**
  los actualiza si cambia tu IP. Si no quieres mostrar tu IP, usa el **relay con VPS** o **TCPShield**.
- El backend corre como el usuario `quesito` (nunca root). Lo que necesita privilegios pasa por `quesito-helper`,
  que solo acepta órdenes fijas y datos validados.

<img src="docs/readme/divider.svg" width="100%" alt="">

## 🚀 Instalación en un servidor nuevo

<img align="right" src="frontend/src/assets/quesicat/happy.webp" width="130" alt="Quesi-Cat contento">

En **Debian 12** limpio, un solo script instala todo: Nginx, PostgreSQL, Java 21, Node.js 22, PM2, el usuario
`quesito`, la base de datos con claves aleatorias, compila el panel y crea tu usuario admin.

```bash
curl -fsSL https://raw.githubusercontent.com/Sxnr/quesito-hosting/main/deploy/install.sh -o install.sh
```

```bash
sudo bash install.sh --dominio panel.tudominio.com --admin tu_usuario
```

Se puede correr de nuevo sin miedo: respeta el `.env` y la base de datos que ya existan.

<br clear="right">

Después sigue **[SERVIDOR.md](SERVIDOR.md)** para el router, Cloudflare, el firewall y el resto, paso a paso.

### 🔄 Actualizar

Baja los cambios, instala, migra la base, compila y reinicia (nunca toca tu `.env`):

```bash
sudo bash /opt/completo-hosting/deploy/actualizar.sh
```

### 🧰 El comando `quesito`

| Comando | Qué hace |
|---|---|
| `sudo quesito estado` | Si el panel responde, memoria, disco y versión |
| `sudo quesito logs [n]` | Últimas líneas del log (`seguir` para verlo en vivo) |
| `sudo quesito reiniciar` | Reinicia el panel guardando antes los servidores de juego |
| `sudo quesito actualizar` | Lo mismo que `actualizar.sh` |
| `sudo quesito admin <usuario>` | Crea un admin o le pone una contraseña nueva |
| `sudo quesito respaldo-db` | Copia de la base de datos en `/var/backups/quesito` |
| `sudo quesito red` | Diagnóstico de red (IP pública, puertos, DNS) |

<img src="docs/readme/divider.svg" width="100%" alt="">

## 💻 Desarrollo local

<details>
<summary><b>Requisitos y pasos</b></summary>

<br>

**Requisitos:** Node.js 20+ y PostgreSQL 15+. Java solo si pruebas Minecraft, y PHP-FPM + Nginx solo para Web Hosting.

```bash
git clone https://github.com/Sxnr/quesito-hosting.git
```

**Backend** (puerto 3001):

```bash
cd quesito-hosting/backend && cp .env.example .env
```

Edita `.env` (`DB_*` y `JWT_SECRET` de 32+ caracteres) y luego:

```bash
npm install && npm run migrate && npm run create-admin -- tu_usuario && npm run dev
```

**Frontend** (en otra terminal):

```bash
cd quesito-hosting/frontend && cp .env.example .env && npm install && npm run dev
```

**Antes de subir cambios:**

```bash
cd backend && npm run build && npm test
```

```bash
cd frontend && npx tsc -b && npx eslint src && npm run build
```

El CI de GitHub Actions corre lo mismo en cada push, más `npm audit` y ShellCheck de los scripts de `deploy/`.

</details>

<details>
<summary><b>⚙️ Variables de entorno principales</b></summary>

<br>

Todas están explicadas en [`backend/.env.example`](backend/.env.example). Las más importantes:

| Variable | Para qué |
|---|---|
| `JWT_SECRET` | Obligatoria, 32+ caracteres (`openssl rand -hex 48`) |
| `DB_HOST` · `DB_NAME` · `DB_USER` · `DB_PASSWORD` | Base de datos del panel |
| `MC_DOMAIN` · `CLOUDFLARE_API_TOKEN` · `CLOUDFLARE_ZONE_ID` | Dominios de los servidores |
| `MC_PORT_SCAN_LIMIT` | Cuántos puertos desde 25565 (igual que en el router) |
| `CURSEFORGE_API_KEY` | Buscar modpacks en CurseForge (Modrinth no necesita) |
| `BACKUP_MIRROR_DIR` | Copia de todos los backups en otro disco |
| `POWER_WOL_MAC` · `POWER_WOL_BROADCAST` | Encender el equipo con Wake-on-LAN |
| `HEARTBEAT_URL` | Monitor externo (healthchecks.io) |
| `API_DOCS=1` | Activa la documentación de la API en `/api/docs` |

</details>

<img src="docs/readme/divider.svg" width="100%" alt="">

## 👥 Usuarios y permisos

| Rol | Qué puede hacer |
|---|---|
| **admin** | Todo: crear y borrar servidores, usuarios, ajustes, energía… |
| **amigo** (`viewer`) | Solo los servidores que un admin le asigne, con un nivel por servidor |

Niveles de un amigo, de menos a más: **Ver** → **Operar** (encender, apagar, consola) → **Gestionar** (backups,
tareas, ajustes) → **Archivos** (subir y editar archivos, plugins). Quitar un permiso aplica al instante.

<img src="docs/readme/divider.svg" width="100%" alt="">

## 🎨 Diseño y Quesi-Cat

Tema **claro y oscuro** con la paleta de la casa: naranja `#ff9f1c` y amarillo `#ffd23f`. Títulos en
*Clash Display*, texto en *Inter* y consolas en *JetBrains Mono*. Las animaciones respetan
"reducir movimiento" del sistema.

<div align="center">

| <img src="frontend/src/assets/quesicat/idle-1.webp" width="96" alt="tranquilo"> | <img src="frontend/src/assets/quesicat/happy.webp" width="96" alt="contento"> | <img src="frontend/src/assets/quesicat/alert.webp" width="96" alt="en alerta"> | <img src="frontend/src/assets/quesicat/sleep.webp" width="96" alt="durmiendo"> | <img src="frontend/src/assets/quesicat/minecraft.webp" width="96" alt="con pico"> |
|:---:|:---:|:---:|:---:|:---:|
| Tranquilo | Contento<br><sub>al pasarle el mouse</sub> | ¡Alerta!<br><sub>algo se cayó</sub> | Durmiendo | Minando<br><sub>en Minecraft</sub> |

</div>

Quesi-Cat respira, parpadea y en el login sigue lo que escribes y **se tapa los ojos** cuando escribes la
contraseña. Las caídas le llegan al instante por WebSocket y lo anuncia también a los lectores de pantalla.

<img src="docs/readme/divider.svg" width="100%" alt="">

## 📁 Estructura

<details>
<summary><b>Ver carpetas</b></summary>

<br>

```
quesito-hosting/
├── backend/                 API Fastify + WebSocket (TypeScript)
│   ├── src/
│   │   ├── minecraft/       Servidores, modpacks, plugins, backups, tareas, enrutador, TCPShield
│   │   ├── terraria/        Servidores Vanilla/TShock y plugins
│   │   ├── teamspeak/       Servidores de voz y ServerQuery
│   │   ├── bots/            Supervisor de bots, .env, archivos y backups
│   │   ├── services/        Cloudflare, DDNS, monitoreo, permisos, web, bases de datos…
│   │   ├── routes/          Rutas REST por módulo
│   │   ├── utils/           Rutas seguras, puertos, copia de backups, cifrado…
│   │   └── config/          Configuración desde el .env
│   ├── sql/migrations/      Migraciones (npm run migrate)
│   ├── templates/bots/      Plantillas discord.js, discord.py y mineflayer
│   └── test/                Tests (npm test)
├── frontend/                React 19 + Vite + Zustand + Framer Motion
│   └── src/
│       ├── pages/           Una página por sección
│       ├── components/      Pestañas, tarjetas, Quesi-Cat…
│       ├── assets/quesicat/ Los dibujos de Quesi-Cat
│       └── styles/          CSS por módulo (tema claro/oscuro)
├── deploy/                  install.sh, actualizar.sh, comando quesito, seguridad, panel sin root
├── docs/readme/             Banners animados de este README
├── SERVIDOR.md              Guía de puesta en marcha
└── ROADMAP.md               Lo hecho y lo que viene
```

</details>

> [!NOTE]
> **Nombres internos.** El panel se llama *Quesito Hosting*, pero por compatibilidad con el servidor ya instalado
> se mantienen los nombres técnicos antiguos: la carpeta `/opt/completo-hosting`, el proceso de PM2
> `completo-hosting-backend`, la base de datos `completos_hosting` y los archivos `completo-web-<id>` de Nginx y
> PHP-FPM. Cambiarlos obligaría a mover carpetas y rehacer la configuración del servidor sin ninguna ventaja.
> Todos los scripts de `deploy/` ya los usan, así que no hay que cambiar nada a mano.

<img src="docs/readme/divider.svg" width="100%" alt="">

## 📚 Documentación

| Documento | Contenido |
|---|---|
| 🛠️ [SERVIDOR.md](SERVIDOR.md) | Router, Cloudflare, firewall, modpacks, Terraria, TeamSpeak, seguridad, backups en otro disco, TCPShield |
| 🗺️ [ROADMAP.md](ROADMAP.md) | Todo lo hecho por fases y lo que queda |
| ⚙️ [backend/.env.example](backend/.env.example) | Cada variable con su explicación |
| 🔌 `/api/docs` | La API completa (Swagger), con `API_DOCS=1` |

<br>

<div align="center">

<img src="frontend/src/assets/quesicat/sleep.webp" width="110" alt="Quesi-Cat durmiendo">

<sub>Hecho con 🧡 en Chile · Quesi-Cat duerme tranquilo mientras tus servidores corren</sub>

<sub>MIT © Quesito Hosting</sub>

</div>
