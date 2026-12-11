-- =========================================================
-- Monitoreo: historial de métricas (1 fila por minuto) y alertas
-- =========================================================

CREATE TABLE IF NOT EXISTS metrics_history (
  ts          TIMESTAMPTZ PRIMARY KEY,
  cpu         REAL,        -- % promedio del minuto
  cpu_max     REAL,        -- % máximo del minuto
  ram_pct     REAL,
  ram_used_gb REAL,
  temp        REAL,        -- °C (NULL si el equipo no la expone)
  rx_kbps     REAL,        -- KB/s promedio recibidos
  tx_kbps     REAL,        -- KB/s promedio enviados
  disk_pct    REAL,
  load1       REAL,
  mc_online   INTEGER,     -- servidores de Minecraft encendidos
  mc_players  INTEGER      -- jugadores conectados en total
);

-- Configuración del monitor (una sola fila, id = 1)
CREATE TABLE IF NOT EXISTS monitor_settings (
  id         INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  settings   JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO monitor_settings (id) VALUES (1) ON CONFLICT DO NOTHING;

-- Registro de alertas enviadas
CREATE TABLE IF NOT EXISTS monitor_alerts (
  id         SERIAL PRIMARY KEY,
  ts         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  kind       VARCHAR(30) NOT NULL,   -- cpu | ram | disk | temp | mc_crash | bot_crash | test
  level      VARCHAR(10) NOT NULL,   -- alert | resolved | info
  message    TEXT NOT NULL,
  delivered  BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS idx_monitor_alerts_ts ON monitor_alerts (ts DESC);
