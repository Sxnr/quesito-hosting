-- =========================================================
-- Eventos programados de Minecraft
-- Un evento empieza según un cron (zona MC_TIMEZONE), dura N minutos,
-- avisa antes en el chat (y en Discord si se pide), ejecuta comandos
-- al empezar y al terminar, y puede encender/apagar el servidor.
-- active_until: si el panel se reinicia con un evento en curso,
--               igual se ejecutan los comandos de cierre a su hora.
-- =========================================================

CREATE TABLE IF NOT EXISTS minecraft_events (
  id              SERIAL PRIMARY KEY,
  instance_id     INTEGER      NOT NULL REFERENCES minecraft_instances(id) ON DELETE CASCADE,
  name            VARCHAR(100) NOT NULL,
  description     TEXT         NOT NULL DEFAULT '',
  icon            VARCHAR(16)  NOT NULL DEFAULT '🎉',
  cron            VARCHAR(100) NOT NULL,
  duration_minutes INTEGER     NOT NULL DEFAULT 60,
  remind_minutes  INTEGER      NOT NULL DEFAULT 10,
  start_commands  TEXT[]       NOT NULL DEFAULT '{}',
  end_commands    TEXT[]       NOT NULL DEFAULT '{}',
  start_server    BOOLEAN      NOT NULL DEFAULT FALSE,
  stop_after      BOOLEAN      NOT NULL DEFAULT FALSE,
  discord         BOOLEAN      NOT NULL DEFAULT FALSE,
  enabled         BOOLEAN      NOT NULL DEFAULT TRUE,
  active_until    TIMESTAMPTZ,
  started_server  BOOLEAN      NOT NULL DEFAULT FALSE,
  last_run_at     TIMESTAMPTZ,
  last_status     VARCHAR(10),
  last_message    TEXT,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_mc_events_instance ON minecraft_events (instance_id);
