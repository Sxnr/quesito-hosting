module.exports = {
  apps: [
    {
      name:        'completo-hosting-backend',
      cwd:         '/opt/completo-hosting/backend',
      script:      'dist/index.js',
      instances:   1,
      autorestart: true,
      watch:       false,
      max_memory_restart: '512M',
      // Apagado limpio: PM2 avisa solo al panel (no a los servidores de juego)
      // y le da 60 s para guardar los mundos y cerrar todo en orden
      kill_timeout: 60000,
      treekill:     false,
      env_production: {
        NODE_ENV: 'production',
        PORT:     3001,
      },
      error_file: '/var/log/completo-hosting/backend-error.log',
      out_file:   '/var/log/completo-hosting/backend-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
    },
  ],
}
