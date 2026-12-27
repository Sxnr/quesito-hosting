# 🐱 Quesito Hosting — Roadmap

> Última revisión: 11-12-2026 · Estado actual: **funcionando en la casa nueva (Movistar)** — panel en `dashboard.quesitohosting.shop`, Minecraft por dominio propio con IP pública (sin CGNAT) y DDNS.
>
> Este roadmap reemplaza a la sección "Roadmap" del README como fuente de verdad.
> Cada tarea tiene prioridad (**P0** bloqueante · **P1** importante · **P2** mejora) y
> el archivo afectado cuando aplica. Marca `[x]` al terminar.

---

## 🗺️ Resumen de fases

| Fase | Objetivo | Cuándo |
|---|---|---|
| **0 — Mudanza y red** | Servidor funcionando en la casa nueva con IP pública | Antes de encenderlo |
| **1 — Seguridad crítica** | Cerrar agujeros que permiten ejecutar comandos o escapar carpetas | Antes de exponer Minecraft a internet |
| **2 — Minecraft con dominio** | `mi-server.quesitohosting.shop` funcionando sin puerto | Justo después de la mudanza |
| **3 — Orden y consistencia** | Nombres, roles, Nginx, documentación coherente | En paralelo a la fase 2 |
| **4 — Calidad y estabilidad** | Tests, CI, logs, backups | Siguiente mes |
| **5 — Funciones nuevas** | SSL, Adminer, alertas, webhooks, plantillas… | Continuo |

---

## 🚚 Fase 0 — Mudanza a Movistar (infraestructura)

No es código, pero sin esto nada de la fase 2 funciona.

- [x] **P0** Verificar que Movistar entrega **IP pública** (no CGNAT)
  - Comparar la **IP WAN** del router con `https://ifconfig.me`.
  - Si la WAN es `100.64.x.x`–`100.127.x.x`, `10.x`, `172.16–31.x` o `192.168.x` → hay CGNAT → llamar a Movistar y pedir salir del CGNAT / IP pública.
- [x] **P0** Reservar **IP local fija** para el servidor (reserva DHCP en el router, ej. `192.168.1.50`).
- [x] **P0** **Port forwarding** en el router: TCP `25565–25600` → IP local del servidor.
- [x] **P0** Abrir el firewall de Debian: `ufw allow 25565:25600/tcp`.
- [x] **P1** Reinstalar/verificar `cloudflared` para el **panel web** (el panel sigue por túnel, eso sí funciona bien con HTTP).
- [ ] **P1** Configurar Wake-on-LAN de nuevo (la MAC/broadcast puede cambiar con la red nueva) → `POWER_WOL_*` en `.env`.
- [ ] **P2** UPS o al menos "encender tras corte de luz" en la BIOS.

---

- [x] **P0** Desactivar la suspensión automática del servidor (GNOME lo dormía → error 522)
- [x] **P2** Limpieza de disco: `/mc` (37 GB de modpacks), Playit, Wine
- [x] **P2** El dominio raíz `quesitohosting.shop` apunta al parking de Namecheap: decidir si redirige al panel o a una landing ✅ *landing pública en `/`, panel en `/panel`; falta apuntar el dominio al túnel (SERVIDOR.md §7)*

## 🔐 Fase 1 — Seguridad crítica (fixes)

Hallazgos reales del código. Son lo primero porque el panel controla todo el servidor.

- [x] **P0 · Inyección de comandos en `git clone`**
  `backend/src/bots/BotManager.ts:149` arma `git clone "${meta.repo}"` con `execSync` (pasa por shell). Una URL con `$(...)` ejecuta comandos como el usuario del backend.
  **Fix:** usar `spawn('git', ['clone', '--depth', '1', '--', repo, botDir])` sin shell y validar que la URL sea `https://` o `git@`.
- [x] **P0 · Escape de carpeta en `safeResolve`** ✅ *utils/safePath.ts*
  `backend/src/routes/minecraft.ts:13`, `backend/src/bots/BotManager.ts:41`, `backend/src/services/webhosting.ts:29` comparan con `startsWith(base)` sin separador: `/servers/mundo` deja pasar `/servers/mundo-otro/...`.
  **Fix:** `resolved === base || resolved.startsWith(base + path.sep)`; extraer a una utilidad común `utils/safePath.ts`.
- [x] **P0 · Permisos por rol incompletos** ✅ *hook `requireAdmin`*
  `routes/bots.ts` tiene ~21 endpoints y solo 1 chequeo de admin; `routes/processes.ts` no tiene ninguno (un `viewer` puede reiniciar `ssh`/`nginx`). Un viewer que sube archivos o edita el `.env` de un bot = ejecución de código.
  **Fix:** hook `requireAdmin` reutilizable y aplicarlo a toda acción que escriba, ejecute o reinicie.
- [x] **P0 · Secreto JWT por defecto**
  `backend/src/index.ts:62` usa `"fallback-secret-cambiar"` si falta `JWT_SECRET`.
  **Fix:** abortar el arranque si `JWT_SECRET` no existe o tiene < 32 caracteres en producción.
- [x] **P1 · Rate limit en login** — añadir `@fastify/rate-limit` en `/api/auth/login` (fuerza bruta). ✅ *usa la IP real de Cloudflare*
- [x] **P1 · Contraseñas de bases de datos en texto plano** en `database_instances.db_password` → cifrarlas (AES-GCM con clave en `.env`).
- [x] **P1 · Token en la URL del WebSocket** (`?token=`) queda en logs de Nginx → usar un ticket corto de un solo uso (`POST /api/ws-ticket`) o enviar el token en el primer mensaje.
- [x] **P1 · Ejecutar el backend sin root** con usuario `quesito` + reglas `sudoers` solo para `systemctl reload nginx`, `php-fpm`, `poweroff`. ✅ *`deploy/sin-root/migrar-a-usuario.sh` (con `--deshacer`) + `quesito-helper` con órdenes fijas y datos validados; `deploy/actualizar.sh` para actualizar con un comando*
- [x] **P2** Cabeceras de seguridad (`@fastify/helmet`) y CSP en Nginx.
- [x] **P2** Registro de auditoría: quién hizo qué (start/stop/delete/edit) en una tabla `audit_log`. ✅ *toda acción que cambia algo + intentos de inicio de sesión, con IP; Ajustes → Auditoría con filtros; se guarda 180 días*

---

## ⛏️ Fase 2 — Minecraft con dominio propio (IP pública)

Objetivo: el jugador escribe `mi-server-survival.quesitohosting.shop` y entra, sin puerto.

```
SRV  _minecraft._tcp.mi-server-survival  →  mi-server-survival.quesitohosting.shop : 25566
A    mi-server-survival                  →  <IP pública Movistar>   (nube GRIS, sin proxy)
Router: 25565–25600 → servidor  ·  Instancia escuchando en 25566
```

### Fixes de lo actual
- [x] **P0** El modo túnel TCP **no sirve para Minecraft** (Cloudflare solo proxya HTTP salvo Spectrum de pago). Dejar de usarlo para Minecraft.
- [x] **P0** `services/cloudflare.ts` → `ensureDns`: con IP crea un **CNAME a una IP** (inválido). Debe crear un **registro A** `proxied: false`.
- [x] **P0** `resolveTarget()` prefiere siempre el túnel si existe `CLOUDFLARE_TUNNEL`. Como el panel seguirá con túnel, Minecraft también intentaría usarlo.
  **Fix:** nueva variable `MC_NETWORK_MODE=public_ip | tunnel` (por defecto `public_ip`).
- [x] **P1** Eliminar `services/PlayitManager.ts` (IP `172.22.165.77` y direcciones playit hardcodeadas) o dejarlo como modo opcional `MC_NETWORK_MODE=playit`. ✅ *eliminado*
- [x] **P1** Al **borrar** una instancia, borrar también sus registros A + SRV en Cloudflare.
- [x] **P1** Al **cambiar** el subdominio, borrar los registros antiguos.

### Nuevo
- [x] **P0 · Servicio DDNS** (`services/ddns.ts`): cada 5 min consulta la IP pública; si cambió, actualiza **todos** los registros A de Minecraft en Cloudflare. Mostrar en el dashboard "IP pública actual / última actualización". ✅ *backend + `GET /api/minecraft/ddns`; falta mostrarlo en el dashboard*
- [x] **P1** Registro base `mc.quesitohosting.shop` como respaldo (`mc.quesitohosting.shop:25566`). ✅ *`MC_BASE_RECORD`*
- [x] **P1** Rango de puertos configurable `MC_PORT_RANGE=25565-25600` y error claro cuando se agota. ✅ *`MC_PORT_SCAN_LIMIT=36`*
- [x] **P1** Botón **"Probar conexión"** en la pestaña Red y Dominio (resolver SRV + conectar al puerto desde fuera, o vía una API de comprobación). ✅ *en la pestaña Info: encendido → puerto → DNS (A y SRV) → prueba desde internet, cada paso con cómo arreglarlo*
- [x] **P1 · Importar modpacks** (Forge, NeoForge, Fabric, Quilt, Paper, Vanilla): desde una carpeta del servidor (`MC_IMPORT_DIRS`, por defecto `/mc`) o subiendo un `.zip`. Detecta el loader, la versión y cómo arrancar (`-jar`, `@unix_args.txt` o correr el instalador al primer arranque) y elige el Java correcto. ✅
- [x] **P1 · Buscar modpacks** en Modrinth y CurseForge e instalarlos como servidor nuevo (en segundo plano, con progreso). Solo baja lo que sirve en un servidor (los mods "solo cliente" se omiten), verifica cada archivo con su hash y descarga solo de los sitios oficiales. CurseForge usa el server pack oficial si existe y necesita `CURSEFORGE_API_KEY`. ✅
- [x] **P1** **Enrutador por dominio**: varios servidores en el puerto 25565 según el dominio con el que entra el jugador. ✅ *Minecraft → Enrutador*
- [x] **P2** Auto-reinicio opcional de un servidor de Minecraft cuando se cae (hoy solo avisa a Discord). ✅ *también Terraria; máx. 3 intentos en 10 min y luego alerta*
- [x] **P1 · Anti-DDoS**: relay VPS + WireGuard que oculta la IP de casa (`EDGE_IP`), firewall nftables con límites por IP, fail2ban y revisión de seguridad en Ajustes. ✅ *`deploy/seguridad/`, SERVIDOR.md §9*
- [x] **P2** Integración opcional con **TCPShield** (solo Minecraft Java, ping alto desde Chile). ✅ *por servidor en Red y Dominio: el dominio pasa a CNAME a TCPShield (sin A ni SRV, el DDNS no lo toca), muestra el origen para copiar, instala el plugin/mod de IP real y la prueba de conexión lo entiende (SERVIDOR.md §11.5c)*
- [x] **P2** Migración SQL para limpiar columnas obsoletas (`tunnel_address`) cuando se elimine playit. ✅ *`015_drop_tunnel_address.sql`*

---

## 🧹 Fase 3 — Orden y consistencia (fixes)

- [x] **P1 · Nombres mezclados** "completo/completos" vs "quesito": ✅ *decidido: la marca es Quesito en todo lo visible; los nombres técnicos (`/opt/completo-hosting`, PM2 `completo-hosting-backend`, DB `completos_hosting`, archivos `completo-web-<id>`) se quedan por compatibilidad y están explicados en el README. Migrarlos solo movería cosas en el servidor sin beneficio*
  `backend/package.json`, `ecosystem.config.js` (`/opt/completo-hosting`, logs), `nginx.conf` (`root`), `backend/.env.example` (`completos_hosting`), `sql/*.sql`, rutas de bots en el README.
  **Fix:** unificar en `quesito-hosting` y documentar la migración de carpetas/DB en el servidor.
- [x] **P1 · Roles inconsistentes:** README dice `admin/user`, el código y SQL usan `admin/viewer` → alinear el README (o definir los roles nuevos de la fase 5).
- [x] **P1 · Nginx sin WebSocket para bots:** `nginx.conf` no tiene `Upgrade` para `/api/bots/` → la consola en vivo de bots falla en producción. Mejor: un único `location` que haga upgrade para cualquier `/api/*/ws`.
- [x] **P1** Sistema de **migraciones SQL** ordenadas (`sql/migrations/001_...sql`) + script `npm run migrate`, en vez de ejecutar archivos sueltos a mano. ✅ *`npm run migrate`*
- [x] **P2** Partir archivos gigantes: ✅ *`minecraft/jars.ts` sale de `MinecraftManager`; `routes/minecraft.ts` se divide en `minecraftImport.ts` y `minecraftNetwork.ts`; `MinecraftDetailPage.tsx` queda en 234 líneas con una pestaña por archivo en `components/minecraft/detail/`. `BotManager.ts` se divide en `botTypes`, `botEnv`, `botFiles` y `processTree`*
  `MinecraftDetailPage.tsx` (1525 líneas) → una carpeta con un componente por pestaña;
  `routes/minecraft.ts` (957) → `files`, `jars`, `network`, `console`;
  `BotManager.ts` (709) → supervisor / git / archivos.
- [x] **P2** `npm audit`: 24 vulnerabilidades en dependencias del backend (4 críticas) → actualizar paquetes ✅ *Fastify 5, bcrypt 6; fuera `deasync` y `archiver` (ahora `yazl`); 0 vulnerabilidades*
- [x] **P2** Eliminar los `err: any` del backend (ya se hizo en el frontend). ✅ *`utils/errors.ts`; cero `any` en el backend*
- [x] **P2** Purga de CSS legacy no usado. ✅ *clases y animaciones sin uso eliminadas; páginas cargadas por partes (sin el aviso de >500 kB)*
- [x] **P2** README: actualizar estructura, variables de red y apuntar a este ROADMAP.

---

## 🧪 Fase 4 — Calidad y estabilidad

- [x] **P1 · Monitoreo**: historial de métricas (1 punto/min, 30 días) en la sección Monitoreo; red en KB/s; temperatura real del CPU (hwmon `coretemp`); alertas a Discord por CPU/RAM/disco/temperatura sostenidos y por caídas de Minecraft o bots. ✅
- [x] **P1** Diseño móvil: la barra lateral no se colapsa en pantallas chicas (afecta a todas las páginas). ✅ *cajón con ☰*

- [x] **P1** **CI en GitHub Actions**: `tsc` + `eslint` + `build` de backend y frontend en cada push/PR. ✅ *además tests, `npm audit` y ShellCheck de los scripts de deploy*
- [x] **P1** **Tests** de lo más delicado. ✅ *`npm test` (runner de Node, sin dependencias nuevas): rutas seguras y enlaces simbólicos, `normalizeSubdomain`, IPs públicas, cifrado, 2FA (vectores RFC 6238), registros con rotación y reencendido*
- [x] **P2** Tests de asignación de puertos y de `cloudflare.ensureDns` con la API simulada. ✅ *`utils/ports.ts` compartido por Minecraft y Terraria (ahora también reserva el puerto de server.properties); `test/ports.test.ts` y `test/cloudflareDns.test.ts`*
- [x] **P1** **Backups programados** de mundos de Minecraft y bots (zip diario con retención de N días, a otro disco). ✅ *bots con pestañas Backups y Tareas; `BACKUP_MIRROR_DIR` copia todos los backups (Minecraft, Terraria, TeamSpeak y bots) a otro disco con la misma retención, y restaurar usa la copia si falta el original (SERVIDOR.md §10.4)*
- [x] **P1** **Logs persistentes con rotación** por bot y por servidor de Minecraft (hoy solo en memoria). ✅ *Minecraft, Terraria, TeamSpeak y bots en `logs/<tipo>/<id>.log` (10 MB × 5 por defecto) + botón **Descargar** en cada consola*
- [x] **P2** Endpoint `/api/health` + monitor externo (UptimeRobot / healthchecks.io). ✅ *`HEARTBEAT_URL` + aparece en la nota de seguridad*
- [x] **P2** Apagado limpio: al detener el backend, `stop` ordenado de los servidores de Minecraft (guardar mundo) antes de salir. ✅ *Minecraft, Terraria, TeamSpeak y bases de datos; y al volver se prenden solos los que estaban encendidos*
- [x] **P2** Script de instalación `install.sh` para Debian 12 (dependencias, usuario, carpetas, PM2, Nginx). ✅ *`deploy/install.sh`: Java 21, Node 22, PostgreSQL, usuario `quesito` sin root, claves aleatorias; se puede volver a correr*

---

## ✨ Fase 5 — Funciones nuevas

### Minecraft
- [x] **P1** Backups/restore de mundos desde la interfaz (con programación). ✅ *pestañas Backups y Tareas*
- [x] **P1** Instalador de **plugins y mods** (Modrinth / Hangar API). ✅ *pestaña Plugins/Mods: buscar, instalar con dependencias, verificar huella, actualizar y quitar*
- [x] **P2** Tareas programadas (reinicio diario, avisos en el chat antes de reiniciar). ✅ *pestaña Tareas: backup, reinicio y apagado con aviso en el chat (N min, 1 min y 10 s), encender y comandos*
- [x] **P2** Soporte **Bedrock** (Geyser o servidor nativo) y versiones de Java por instancia. ✅ *Geyser + Floodgate en un clic (Paper/Purpur/Spigot/Fabric/NeoForge), mismo puerto en UDP; versiones de Java ya estaban*
- [x] **P2** Gráfica de TPS/RAM por instancia. ✅ *TPS (Paper/Spigot/Forge/NeoForge), RAM y CPU cada minuto, últimas 24 h, en la pestaña Info*

### Archivos de los servidores
- [x] **P1** Administrador de archivos completo para Minecraft y Terraria. ✅ *subida por partes (sin el límite de 100 MB de Cloudflare), arrastrar y soltar, mover/copiar/renombrar, comprimir/descomprimir, descargar carpetas en .zip, editor con Ctrl+S, protección contra enlaces simbólicos*
- [x] **P1** Subir mundos en .zip/.tar.gz/.rar (antes fallaba con "formato no soportado"). ✅ *busca el level.dat aunque venga en subcarpetas, soporta Paper/Spigot y avisa si es de Bedrock*

### Terraria
- [x] **P1** Servidores Vanilla y TShock: crear, consola en vivo, contraseña, subir/bajar mundos, dominio propio. ✅
- [x] **P2** Backups y tareas programadas para Terraria (reusar el sistema de Minecraft). ✅ *mismo programador; backup en caliente con `save`*
- [x] **P2** Instalar plugins de TShock desde el panel. ✅ *subir .dll/.zip o instalar la última versión de un repo de GitHub; sobreviven a "Reinstalar"; avisa de actualizaciones*

### TeamSpeak
- [x] **P1** Servidores de voz TeamSpeak 3: crear, encender/apagar, canales y usuarios en vivo, expulsar/banear, crear canales, llave de admin, archivos, dominio y permisos para amigos. ✅ *ServerQuery solo local, secretos tapados en la consola, huella sha256 de la descarga, auto-reinicio*
- [x] **P2** Backups programados de TeamSpeak (snapshot + `ts3server.sqlitedb`). ✅ *backups manuales y programados con retención, restauración, y tareas de reinicio/apagado con aviso a los conectados*
- [ ] **P3** Soporte para el servidor de TeamSpeak 6 cuando salga de beta.

### Bots
- [x] **P1** **Auto-deploy por webhook de GitHub** (push → redeploy). ✅ *firma HMAC, filtro por rama; de paso los bots dejaron de mostrar su .env a usuarios con solo permiso de ver*
- [x] **P2** Plantillas de bots (Discord.js, mineflayer…). ✅ *discord.js, discord.py y mineflayer*
- [x] **P2** Soporte para bots en Python. ✅ *`.venv` propio + requirements.txt/pyproject; y los bots ya no reciben las variables secretas del panel*

### Web Hosting
- [x] **P1** **SSL con Let's Encrypt** (certbot) para sitios con dominio propio. ✅ *botón Activar HTTPS, renovación automática*
- [x] **P2** Subdominios automáticos `sitio.quesitohosting.shop` (mismo sistema DNS de Minecraft). ✅

### Bases de datos
- [x] **P1** **Adminer** integrado. ✅ *entra directo sin escribir la contraseña (cookie de 2 h solo para /adminer)*
- [x] **P2** Backups programados. ✅ *con retención y reinicios con aviso en el chat*

### Panel / plataforma
- [x] **P1** **Alertas** de CPU/RAM/disco/temperatura y de procesos caídos (Discord webhook + Quesi-Cat).
- [x] **P2** Avisos de cambios en Discord: embed con los commits de cada actualización del panel + registro de actividad (quién creó/borró/cambió qué).
- [x] **P1** Conectar `reportError()` del Quesi-Cat a un feed de eventos en tiempo real (en lugar de sondear cada 5 s). ✅ *WebSocket `/api/events/live`, filtrado por permisos*
- [x] **P2** **Roles granulares**: `admin`, `operator`, `viewer` + permisos por módulo e incluso por servidor ("este amigo solo gestiona su servidor"). ✅ *usuarios "amigo" con niveles Ver / Operar / Gestionar / Archivos por servidor (Minecraft, Terraria y bots)*
- [x] **P2** 2FA (TOTP) para admins. ✅ *para cualquier usuario: QR, 8 códigos de recuperación, sin reutilizar códigos, el admin puede quitárselo a otro y `npm run reset-2fa` por si te quedas fuera*
- [x] **P1** Seguridad del panel: cabeceras Helmet + CSP, tickets de un solo uso para las consolas en vivo (el token de sesión ya no va en la URL) y contraseñas de bases de datos / TeamSpeak cifradas (AES-256-GCM). ✅
- [x] **P2** Historial de métricas (Prometheus + Grafana o retención en Postgres). ✅ *retención en Postgres, 30 días (sección Monitoreo)*
- [x] **P2** API documentada con Swagger (`@fastify/swagger`). ✅ *`/api/docs` con `API_DOCS=1`*
- [x] **P2** CLI `quesito`. ✅ *estado, logs, reiniciar, actualizar, admin, respaldo-db, red*
- [x] **P2** Animaciones de entrada en las líneas de consola. ✅ *animación CSS corta, respeta "movimiento reducido"*

---

# 🚀 Etapa 2 — Hosting avanzado

> Llevar el panel a la escala de un hosting completo: todo lo que se pueda hacer desde el panel, sin escribir
> comandos ni entrar al juego. Se trabaja por fases; cada fase va en su propia rama y se une a `main` al terminar.

| Fase | Contenido |
|---|---|
| **H1 — Juegos** ✅ | Jugadores, estadísticas, herramientas de mundo, versiones, proxy, tienda de mundos, estabilidad |
| **H2 — Bots, web, bases y archivos** ✅ | Panel de bots de Discord, runtimes, deploy web, SQL, backups fuera de casa, papelera |
| **H3 — Uso diario, avisos, estadísticas, servidor y red** ✅ | Ctrl+K, widgets, campanita, uptime, salud de discos, mantenimiento |
| **H4 — Seguridad, comunidad y Quesi-Cat** ✅ | Sesiones, avisos de login, accesorios, sonidos, tour |

## 🎮 Fase H1 — Juegos

### Jugadores (Minecraft)
- [x] Pestaña **Jugadores**: conectados con **skin**, **rango** (OP / grupo de LuckPerms), whitelist, OPs y baneados con botones.
- [x] **Acciones completas** sobre cada jugador sin comandos: modo de juego, tp, curar, alimentar, experiencia, efectos, kick, ban, mensaje privado…
- [x] **Estadísticas** por jugador: horas jugadas, última conexión, muertes, bloques, distancia (sin ranking).
- [x] **Monitor de ping** de cada jugador conectado.
- [x] **Recuperar ítems tras una muerte** — *activable por servidor* (apagado por defecto).

### Crear y administrar servidores
- [x] **Asistente "crear servidor para…"** (vanilla con amigos, técnico, minijuegos, pruebas de plugins…).
- [x] **Clonar servidor**.
- [x] **Cambiar la versión** de Minecraft con un clic (aviso de plugins/mods incompatibles).
- [x] **Pre-generar el mundo** (Chunky) con barra de progreso.
- [x] **Mapa del mundo** (BlueMap) dentro del panel.
- [x] **Editor de mundo** más intuitivo: hora, clima, dificultad, reglas con interruptores y explicación.
- [x] **MOTD, reglas e ícono** completos y didácticos, con vista previa.
- [x] **Proxy Velocity** en un clic (lobby + varios servidores, con reenvío seguro; BungeeCord no se ofrece porque su reenvío no es seguro).
- [x] **Servidores temporales** para pruebas (por ejemplo, probar un plugin propio) que se borran solos.
- [x] **Tienda de mundos** (sección aparte, como los modpacks).
- [x] **Mundos por temporada**: archivar el mundo y empezar otro.
- [x] **Pack de mods para amigos**: un `.zip` o link con los mods del servidor que necesita el cliente.
- [x] **Eventos programados** (encender, avisar, apagar).

### Estabilidad y rendimiento
- [x] **Apagado automático** si no hay jugadores y **encender al entrar**.
- [x] **Detector de crasheos** que explica qué falló.
- [x] **Arranque seguro** sin los últimos mods/plugins si no enciende.
- [x] **Backup antes de cambios riesgosos** — *activable* (apagado por defecto, para no llenar el disco).
- [x] **Buscador de lag** (Spark).
- [x] **Consola con autocompletado** e historial que se puede buscar.

### Otros juegos
- [ ] Terraria: **usuarios y grupos de TShock** — *pendiente de confirmar*.
- [x] Sección **"Próximamente"** para más juegos (Valheim, Palworld, Satisfactory, Project Zomboid…) con votos de **Me interesa** para elegir cuál va primero.

## 🤖 Fase H2 — Bots, web, bases de datos y archivos
- [x] **Panel del bot de Discord**: servidores, usuarios y comandos registrados.
- [x] **Logs de bots** con filtros y descarga.
- [x] **Elegir runtime y versión** por bot (Node, Bun, Deno, Python, Java, Go, Rust…), descargadas aparte sin tocar el sistema.
- [x] **Reinicio si un bot pasa de cierta memoria**.
- [x] **Variables secretas compartidas** entre bots.
- [x] **Desplegar sitios desde GitHub** con cada push (rama, comando de build, carpeta a publicar e historial con registros).
- [x] **Versión de PHP** por sitio (las que estén instaladas en el servidor).
- [x] **Consola SQL** con historial, favoritas y modo solo lectura (PostgreSQL y MySQL/MariaDB).
- [x] **Importar y exportar** bases en `.sql` (también `.sql.gz`).
- [x] **Backup fuera de casa**: Google Drive, Dropbox u otro remoto de rclone pegando el token; o descargar el `.zip`.
- [x] **Verificación** de que los backups no están corruptos (al crearse y cada semana, con aviso por Discord).
- [x] **Papelera de reciclaje** de 7 días en el gestor de archivos.
- [x] **Historial de versiones** de archivos de configuración, con diferencias y restaurar.
- [x] **Limpieza de disco** con un clic.

## 📊 Fase H3 — Uso diario, avisos, estadísticas, servidor y red
- [x] **Paleta de comandos (Ctrl+K)**: buscar páginas, servidores y acciones.
- [x] **Acciones en grupo** (encender, apagar, reiniciar, respaldar varios a la vez).
- [x] **Widgets del dashboard** a gusto (se guardan en tu cuenta).
- [x] **Atajos de teclado** (`?` muestra la lista, `G` + letra para ir a cada sección).
- [x] **Campanita de notificaciones** que lleva a donde vino cada aviso (los amigos solo ven los de sus servidores).
- [x] **Resumen semanal** a Discord (lunes en la mañana).
- [x] **Muro de novedades**, ordenado por día y con buscador.
- [x] **Historial de uptime** estilo calendario (30 y 90 días).
- [x] **Ranking de consumo** con aviso cuando un servidor usa más de lo normal.
- [x] **Proyección de disco** (cuándo se llenaría).
- [x] **Consumo eléctrico** estimado, con precio del kWh.
- [x] **Prueba de velocidad** programada, con historial (contra Cloudflare).
- [x] **Salud de los discos (SMART)** con aviso diario (necesita `smartmontools`).
- [x] **Actualizaciones del sistema** con un botón (apt, pacman o dnf), con aviso si hay que reiniciar.
- [x] **Puertos de cada servidor** y si están escuchando; prueba desde internet en Minecraft.
- [x] **Modo mantenimiento**: silencia avisos, pausa tareas y auto-reinicios, cartel para todos.
- [x] **Modo ahorro nocturno**: apaga servidores vacíos y los vuelve a prender; CPU en ahorro opcional.
- [x] **Encender y apagar el equipo por horario** (reloj de la placa, `rtcwake`).
- [x] **Alertas de temperatura** con un límite distinto de noche.
- [x] **Bitácora de cambios** con deshacer (y rehacer).
- [x] **Límites de RAM y CPU** por servidor (núcleos, prioridad baja, RAM máxima).
- [x] **Explicación en simple** de cada proceso y servicio.

## 🛡️ Fase H4 — Seguridad, comunidad y Quesi-Cat
- [x] **Sesiones activas** y cerrar sesión a distancia.
- [x] **Aviso de login** desde un lugar nuevo.
- [x] **Registro de lo que hizo cada amigo**.
- [x] **Solicitudes de mods**: el amigo busca y pide; quien tiene «Archivos» lo instala con un clic.
- [x] **Chat del panel** con menciones `@nombre` que avisan en la campanita.
- [x] **Quesi-Cat que reacciona** al estado de los servidores.
- [x] **Quesi-Cat según la hora y las fechas**.
- [x] **Accesorios** de Quesi-Cat a elección.
- [x] **Sonidos opcionales**.
- [x] **Tour de bienvenida**.
- [x] **Easter egg** (código Konami).

## ⚡ Fase MC — Minecraft pesado (eventos de muchos jugadores)
- [x] **TPS en vivo**: medición cada minuto, gráfica de 1/6/24 h, chip en cada tarjeta y aviso si baja de 18 por 3 minutos.
- [x] **Modo evento**: un botón ajusta distancias, mobs, entidades y Paper para muchos jugadores (con copia y vuelta atrás exacta); el procesador va a rendimiento mientras dure.
- [x] **Mapa de entidades**: cuenta por mundo, tipo y chunk, con el lugar exacto para ir a limpiar.
- [x] **Folia** como opción (crear y cambiar versión), con revisión de qué plugins son compatibles, TPS por región e hilos en modo evento.
- [x] **Prueba de carga con bots**: N jugadores falsos entran de a poco y se mide hasta cuántos aguanta fluido.

### Para más adelante
- Perfil de amigo · Informe mensual en PDF · Panel instalable en el celular (PWA) · Más juegos.

---

## ✅ Orden recomendado de trabajo

1. **Fase 1** (seguridad P0): se puede hacer ya, con el servidor apagado.
2. **Fase 2** código (modo IP pública + registro A + DDNS): también se puede hacer ya.
3. **Fase 3** P1 (nombres, Nginx WS, migraciones): antes de reinstalar en la casa nueva, para desplegar limpio.
4. **Fase 0**: mudanza, router, puertos → encender y probar con un servidor de prueba.
5. **Fase 4** → **Fase 5** según prioridades.
