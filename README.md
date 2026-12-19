<div align="center">

<img src="docs/readme/banner.svg" alt="Quesito Hosting — panel self-hosted con su gato Quesi-Cat" width="100%">

<a href="https://github.com/Sxnr/quesito-hosting/actions"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Sxnr/quesito-hosting/ci.yml?branch=main&style=for-the-badge&label=CI&labelColor=1a1208&color=ff9f1c"></a>
<img alt="Debian 12" src="https://img.shields.io/badge/Debian-12-ff9f1c?style=for-the-badge&logo=debian&logoColor=white&labelColor=1a1208">
<img alt="Node.js 22" src="https://img.shields.io/badge/Node.js-22-ffd23f?style=for-the-badge&logo=nodedotjs&logoColor=white&labelColor=1a1208">
<img alt="Sin Docker" src="https://img.shields.io/badge/Docker-no%20hace%20falta-ff9f1c?style=for-the-badge&logo=docker&logoColor=white&labelColor=1a1208">

<img src="docs/readme/modules.svg" alt="Minecraft, Terraria, TeamSpeak, bots, web y bases de datos" width="720">

<a href="https://quesitohosting.shop"><img src="docs/readme/btn-web.svg" height="58" alt="quesitohosting.shop"></a>
<a href="SERVIDOR.md"><img src="docs/readme/btn-guia.svg" height="58" alt="Guía del servidor"></a>
<a href="ROADMAP.md"><img src="docs/readme/btn-roadmap.svg" height="58" alt="Roadmap"></a>
<a href="#instalacion"><img src="docs/readme/btn-instalar.svg" height="58" alt="Instalar"></a>

</div>

<br>

<img src="docs/readme/titulo-que-es.svg" width="100%" alt="¿Qué es Quesito Hosting?">

<img src="docs/readme/intro.svg" width="100%" alt="Un panel web para tu propio servidor con el que manejas servidores de juegos, bots, sitios y bases de datos sin tocar la terminal. Todo corre nativo en Debian, sin Docker: cada servidor es un proceso real y sus archivos viven en tu disco. La mascota es Quesi-Cat, dibujado a partir de Quesito, el gato de la casa.">

<img src="docs/readme/titulo-incluye.svg" width="100%" alt="Qué incluye: seis módulos en un solo panel">

<p align="center">
  <a href="SERVIDOR.md"><img src="docs/readme/card-minecraft.svg" width="49%" alt="Minecraft (Java + Bedrock): Vanilla, Paper, Purpur, Fabric, Forge, NeoForge y Quilt; modpacks de Modrinth y CurseForge en un clic; plugins y mods con dependencias y huella verificada; dominio sin puerto y enrutador por dominio; Geyser + Floodgate y TCPShield opcional."></a>
  <a href="SERVIDOR.md"><img src="docs/readme/card-terraria.svg" width="49%" alt="Terraria (Vanilla y TShock): subir y bajar mundos, contraseña y dominio; plugins desde un .dll, un .zip o un repo de GitHub; backups y tareas programadas; auto-reinicio si se cae."></a>
  <a href="SERVIDOR.md"><img src="docs/readme/card-teamspeak.svg" width="49%" alt="TeamSpeak 3: crear servidores de voz; canales y usuarios en vivo; expulsar, banear y crear canales; llave de admin; backups programados con restauración."></a>
  <a href="SERVIDOR.md"><img src="docs/readme/card-bots.svg" width="49%" alt="Bots 24/7 (Node.js y Python): desde Git (o una carpeta del repo), subida o plantilla; subir un .env completo; auto-deploy con webhook de GitHub; auto-reinicio con protección contra bucles; backups y tareas programadas por bot."></a>
  <a href="SERVIDOR.md"><img src="docs/readme/card-web.svg" width="49%" alt="Web Hosting: sitios estáticos y PHP con PHP-FPM por sitio; HTTPS con Let's Encrypt en un botón y renovación automática; subdominios automáticos; administrador de archivos."></a>
  <a href="SERVIDOR.md"><img src="docs/readme/card-bases.svg" width="49%" alt="Bases de datos: PostgreSQL, MariaDB y MySQL como procesos nativos; Adminer integrado sin escribir la clave; backups programados; contraseñas cifradas."></a>
</p>

<img src="docs/readme/titulo-ademas.svg" width="100%" alt="Y además, para todo el panel">

<img src="docs/readme/ademas.svg" width="100%" alt="Monitoreo de CPU, RAM, red, discos y temperatura con 30 días de historial. Alertas a Discord. Backups copiados a otro disco con BACKUP_MIRROR_DIR. Wake-on-LAN y apagado. Seguridad: 2FA, auditoría, rate limit, Helmet + CSP y panel sin root. Usuarios amigo con un nivel por servidor. Comando quesito. API con Swagger en /api/docs. Landing pública con el panel en /panel.">

<img src="docs/readme/titulo-funciona.svg" width="100%" alt="Cómo funciona">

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

<img src="docs/readme/funciona.svg" width="100%" alt="El panel entra por Cloudflare Tunnel (HTTPS). Los juegos van directo a tu IP con registros A + SRV, el DDNS los actualiza si cambia la IP, o usa el relay con VPS o TCPShield. El backend corre como el usuario quesito y lo que necesita privilegios pasa por quesito-helper.">

<a name="instalacion"></a>
<img src="docs/readme/titulo-instalar.svg" width="100%" alt="Instalación en Debian 12 limpio">

<img src="docs/readme/pasos.svg" width="100%" alt="Paso 1: descarga install.sh. Paso 2: instala con tu dominio y tu admin. Paso 3: configura el router y Cloudflare con SERVIDOR.md.">

Un solo script instala Nginx, PostgreSQL, Java 21, Node.js 22, PM2, el usuario `quesito` y la base con claves
aleatorias, compila el panel y crea tu admin. Se puede repetir sin miedo: respeta el `.env` y la base que ya existan.

```bash
curl -fsSL https://raw.githubusercontent.com/Sxnr/quesito-hosting/main/deploy/install.sh -o install.sh
```

```bash
sudo bash install.sh --dominio panel.tudominio.com --admin tu_usuario
```

Para **actualizar** (baja los cambios, migra, compila y reinicia; nunca toca tu `.env`):

```bash
sudo bash /opt/completo-hosting/deploy/actualizar.sh
```

<img src="docs/readme/titulo-comando.svg" width="100%" alt="El comando quesito, desde la terminal del servidor">

<img src="docs/readme/terminal.svg" width="100%" alt="sudo quesito estado: si el panel responde, memoria, disco y versión. logs [n]: últimas líneas del log (seguir para verlo en vivo). reiniciar: reinicia guardando antes los servidores de juego. actualizar: lo mismo que actualizar.sh. admin <usuario>: crea un admin o le cambia la contraseña. respaldo-db: copia de la base en /var/backups/quesito. red: diagnóstico de red.">

<img src="docs/readme/titulo-permisos.svg" width="100%" alt="Usuarios y permisos">

<img src="docs/readme/permisos.svg" width="100%" alt="admin: todo, incluidos servidores, usuarios, ajustes y energía. amigo (viewer): solo los servidores que un admin le asigne. Niveles de menos a más: Ver, Operar (encender, apagar, comandos), Gestionar (backups, tareas, ajustes) y Archivos (subir y editar, plugins). Quitar un permiso aplica al instante.">

<img src="docs/readme/titulo-diseno.svg" width="100%" alt="Diseño y Quesi-Cat">

<img src="docs/readme/gatos.svg" width="100%" alt="Estados de Quesi-Cat: tranquilo, contento al pasarle el mouse, en alerta cuando algo se cae, durmiendo y minando en Minecraft.">

Tema **claro y oscuro** con la paleta de la casa (naranja `#ff9f1c` y amarillo `#ffd23f`). Quesi-Cat respira,
parpadea, sigue lo que escribes en el login y **se tapa los ojos** con la contraseña. Las caídas le llegan al
instante por WebSocket. Las animaciones respetan "reducir movimiento".

<img src="docs/readme/titulo-stack.svg" width="100%" alt="Hecho con">

<img src="docs/readme/stack.svg" width="100%" alt="TypeScript, Fastify 5, WebSocket, PostgreSQL, Node.js 22, Swagger, React 19, Vite, Zustand, Framer Motion, Nginx, PM2, Debian 12, Cloudflare, Let's Encrypt, PHP-FPM y GitHub Actions.">

<img src="docs/readme/titulo-desarrollo.svg" width="100%" alt="Desarrollo local">

<details>
<summary><b>🐾 Requisitos y pasos</b></summary>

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

El CI corre lo mismo en cada push, más `npm audit` y ShellCheck de los scripts de `deploy/`.

</details>

<details>
<summary><b>🐾 Variables de entorno principales</b></summary>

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

<img src="docs/readme/titulo-estructura.svg" width="100%" alt="Estructura">

<details>
<summary><b>🐾 Ver carpetas</b></summary>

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
├── docs/readme/             SVG animados de este README (node docs/readme/generar.mjs)
├── SERVIDOR.md              Guía de puesta en marcha
└── ROADMAP.md               Lo hecho y lo que viene
```

</details>

> [!NOTE]
> **Nombres internos.** El panel se llama *Quesito Hosting*, pero por compatibilidad con el servidor ya instalado
> se mantienen los nombres técnicos antiguos: la carpeta `/opt/completo-hosting`, el proceso de PM2
> `completo-hosting-backend`, la base de datos `completos_hosting` y los archivos `completo-web-<id>` de Nginx y
> PHP-FPM. Todos los scripts de `deploy/` ya los usan, así que no hay que cambiar nada a mano.

<img src="docs/readme/titulo-docs.svg" width="100%" alt="Documentación">

<p align="center">
  <a href="SERVIDOR.md"><img src="docs/readme/btn-servidor.svg" height="58" alt="SERVIDOR.md: router, Cloudflare, firewall, modpacks, Terraria, TeamSpeak, seguridad, backups y TCPShield"></a>
  <a href="ROADMAP.md"><img src="docs/readme/btn-roadmap2.svg" height="58" alt="ROADMAP.md: lo hecho por fases y lo que queda"></a>
  <a href="backend/.env.example"><img src="docs/readme/btn-env.svg" height="58" alt=".env.example: cada variable explicada"></a>
  <img src="docs/readme/btn-api.svg" height="58" alt="/api/docs: la API completa con Swagger (API_DOCS=1)">
  <img src="docs/readme/btn-licencia.svg" height="58" alt="Licencia MIT">
</p>

<br>

<img src="docs/readme/pie.svg" width="100%" alt="Hecho con cariño en Chile. Quesi-Cat duerme tranquilo mientras tus servidores corren. MIT © Quesito Hosting.">
