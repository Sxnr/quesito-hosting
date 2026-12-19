-- =========================================================
-- Backups y tareas programadas de los bots
-- (mismo formato que Minecraft, Terraria y TeamSpeak).
-- Los bots viven en bots.json, no en una tabla, así que no
-- hay clave foránea: al borrar un bot el panel borra sus filas.
-- =========================================================

CREATE TABLE IF NOT EXISTS bot_backups (
  id           SERIAL PRIMARY KEY,
  instance_id  INTEGER      NOT NULL,                   -- id del bot
  file_name    TEXT         NOT NULL,
  size_bytes   BIGINT       NOT NULL DEFAULT 0,
  scope        VARCHAR(10)  NOT NULL DEFAULT 'world',   -- world (archivos + .env) | full (+ historial git)
  kind         VARCHAR(20)  NOT NULL DEFAULT 'manual',  -- manual | scheduled | pre-restore
  schedule_id  INTEGER,
  note         TEXT,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_bot_backups_instance ON bot_backups (instance_id, created_at DESC);

CREATE TABLE IF NOT EXISTS bot_schedules (
  id            SERIAL PRIMARY KEY,
  instance_id   INTEGER      NOT NULL,                  -- id del bot
  name          VARCHAR(100) NOT NULL,
  cron          VARCHAR(100) NOT NULL,
  action        VARCHAR(20)  NOT NULL,                  -- backup | restart | start | stop
  command       TEXT,
  scope         VARCHAR(10)  NOT NULL DEFAULT 'world',
  keep          INTEGER      NOT NULL DEFAULT 7,
  warn_minutes  INTEGER      NOT NULL DEFAULT 0,
  only_if_online BOOLEAN     NOT NULL DEFAULT FALSE,
  enabled       BOOLEAN      NOT NULL DEFAULT TRUE,
  last_run_at   TIMESTAMPTZ,
  last_status   VARCHAR(10),
  last_message  TEXT,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_bot_schedules_instance ON bot_schedules (instance_id);
