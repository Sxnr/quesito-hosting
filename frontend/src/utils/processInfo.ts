// Explicación en simple de los procesos y servicios que se ven en un servidor Linux

const RULES: [RegExp, string][] = [
  [/^java$/, 'Java: normalmente un servidor de Minecraft (o el proxy Velocity).'],
  [/^(node|nodejs)$/, 'Node.js: el panel Quesito o alguno de tus bots.'],
  [/^PM2/i, 'PM2: mantiene encendido el panel y lo revive si se cae.'],
  [/^(python\d?(\.\d+)?|python)$/, 'Python: probablemente uno de tus bots.'],
  [/^(bun|deno)$/, 'Un bot o programa en JavaScript.'],
  [/^Terraria|^TerrariaServer/i, 'Servidor de Terraria.'],
  [/^TShock|^dotnet$|^mono/i, 'Servidor de Terraria con TShock (corre sobre .NET/Mono).'],
  [/^ts3server/i, 'Servidor de voz TeamSpeak.'],
  [/^postgres|^postmaster/, 'PostgreSQL: la base de datos del panel y de tus proyectos. Abre varios procesos, es normal.'],
  [/^(mysqld|mariadbd)$/, 'MySQL/MariaDB: base de datos.'],
  [/^redis/, 'Redis: base de datos en memoria (caché).'],
  [/^nginx/, 'Nginx: entrega tus páginas web y el panel.'],
  [/^(apache2|httpd)$/, 'Apache: servidor web.'],
  [/^php-fpm|^php\d/, 'PHP: ejecuta los sitios web hechos en PHP.'],
  [/^cloudflared/, 'Cloudflare Tunnel: conecta el panel a internet de forma segura, sin abrir puertos.'],
  [/^(playit|playitd)/, 'playit.gg: túnel para que entren a los juegos sin abrir puertos.'],
  [/^tailscaled?/, 'Tailscale: red privada para entrar al equipo desde fuera.'],
  [/^sshd/, 'SSH: deja entrar por terminal desde otro computador.'],
  [/^fail2ban/, 'Fail2ban: bloquea a quien intenta adivinar contraseñas.'],
  [/^(ufw|nftables|iptables|firewalld)$/, 'Cortafuegos: decide qué conexiones de internet pueden entrar.'],
  [/^(cron|crond)$/, 'Cron: ejecuta tareas programadas del sistema.'],
  [/^systemd$/, 'systemd: el primer proceso del sistema; enciende y vigila a todos los demás.'],
  [/^systemd-journal/, 'Guarda los registros (logs) del sistema.'],
  [/^systemd-logind/, 'Maneja las sesiones de usuario y el botón de encendido.'],
  [/^systemd-udevd/, 'Detecta discos, USB y otros aparatos conectados.'],
  [/^systemd-resolve/, 'Traduce nombres de páginas a direcciones (DNS).'],
  [/^systemd-network/, 'Maneja la red.'],
  [/^systemd-timesyn|^chronyd|^ntpd/, 'Mantiene la hora exacta.'],
  [/^(NetworkManager|dhclient|dhcpcd|wpa_supplicant)$/, 'Conexión a la red (cable o wifi).'],
  [/^(rsyslogd|syslog-ng)$/, 'Guarda los registros (logs) del sistema.'],
  [/^dbus/, 'Mensajería interna entre programas del sistema.'],
  [/^polkitd/, 'Decide qué programas pueden hacer cosas de administrador.'],
  [/^(agetty|getty)$/, 'Pantalla de inicio de sesión de la consola (sin uso si no hay monitor).'],
  [/^(bash|sh|zsh|fish|dash)$/, 'Una terminal abierta (o un script corriendo).'],
  [/^(sudo|su)$/, 'Un comando corriendo como administrador.'],
  [/^(dockerd|containerd)/, 'Docker: contenedores.'],
  [/^smartd$/, 'Vigila la salud de los discos.'],
  [/^(irqbalance)$/, 'Reparte el trabajo de los aparatos entre los núcleos.'],
  [/^thermald$/, 'Cuida la temperatura de la CPU.'],
  [/^(unattended-upgr|apt|apt-get|dpkg|packagekitd)/, 'Instalando o revisando actualizaciones del sistema.'],
  [/^(snapd)$/, 'Snap: otro sistema para instalar programas.'],
  [/^(avahi-daemon)$/, 'Anuncia el equipo en la red local (nombre.local).'],
  [/^(ModemManager|cupsd|bluetoothd)$/, 'Servicio de escritorio que en un servidor normalmente no se usa.'],
  [/^kworker|^ksoftirq|^kthreadd|^rcu_|^migration|^idle_inject|^cpuhp|^watchdog|^kswapd|^khugepaged|^jbd2|^ext4|^scsi_|^nvme|^irq\//, 'Parte del núcleo de Linux: trabajo interno, es normal.'],
  [/^(tar|gzip|zstd|rclone)$/, 'Comprimiendo o copiando: probablemente un backup.'],
  [/^(rtcwake)$/, 'Programando el encendido automático del equipo.'],
]

export function explainProcess(name: string): string | null {
  const n = name.trim()
  for (const [re, text] of RULES) if (re.test(n)) return text
  return null
}

/** Para servicios de systemd ("nginx", "postgresql", "php8.2-fpm"…) */
export function explainService(name: string): string | null {
  const n = name.replace(/\.service$/, '')
  if (/^postgresql/.test(n)) return explainProcess('postgres')
  if (/^php.*fpm/.test(n)) return explainProcess('php-fpm')
  if (/^ssh/.test(n)) return explainProcess('sshd')
  if (/^completo|^quesito/.test(n)) return 'El panel Quesito.'
  return explainProcess(n)
}
