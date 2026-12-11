-- =========================================================
-- Backups de Minecraft y tareas programadas
-- =========================================================

CREATE TABLE IF NOT EXISTS minecraft_backups (
  id           SERIAL PRIMARY KEY,
  instance_id  INTEGER      NOT NULL REFERENCES minecraft_instances(id) ON DELETE CASCADE,
  file_name    TEXT         NOT NULL,
  size_bytes   BIGINT       NOT NULL DEFAULT 0,
  scope        VARCHAR(10)  NOT NULL DEFAULT 'world',   -- world | full
  kind         VARCHAR(20)  NOT NULL DEFAULT 'manual',  -- manual | scheduled | pre-restore
  schedule_id  INTEGER,
  note         TEXT,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_mc_backups_instance ON minecraft_backups (instance_id, created_at DESC);

CREATE TABLE IF NOT EXISTS minecraft_schedules (
  id            SERIAL PRIMARY KEY,
  instance_id   INTEGER      NOT NULL REFERENCES minecraft_instances(id) ON DELETE CASCADE,
  name          VARCHAR(100) NOT NULL,
  cron          VARCHAR(100) NOT NULL,                  -- "min hora díaMes mes díaSemana"
  action        VARCHAR(20)  NOT NULL,                  -- backup | restart | start | stop | command
  command       TEXT,                                   -- para action = command
  scope         VARCHAR(10)  NOT NULL DEFAULT 'world',  -- para action = backup
  keep          INTEGER      NOT NULL DEFAULT 7,        -- backups programados a conservar
  warn_minutes  INTEGER      NOT NULL DEFAULT 5,        -- aviso en el chat antes de reiniciar/apagar
  only_if_online BOOLEAN     NOT NULL DEFAULT FALSE,
  enabled       BOOLEAN      NOT NULL DEFAULT TRUE,
  last_run_at   TIMESTAMPTZ,
  last_status   VARCHAR(10),                            -- ok | error | skipped
  last_message  TEXT,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_mc_schedules_instance ON minecraft_schedules (instance_id);
