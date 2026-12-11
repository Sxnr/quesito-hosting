-- =========================================================
-- Backups y tareas programadas de Terraria
-- (mismo formato que las de Minecraft)
-- =========================================================

CREATE TABLE IF NOT EXISTS terraria_backups (
  id           SERIAL PRIMARY KEY,
  instance_id  INTEGER      NOT NULL REFERENCES terraria_instances(id) ON DELETE CASCADE,
  file_name    TEXT         NOT NULL,
  size_bytes   BIGINT       NOT NULL DEFAULT 0,
  scope        VARCHAR(10)  NOT NULL DEFAULT 'world',   -- world (mundos) | full (+ config y TShock)
  kind         VARCHAR(20)  NOT NULL DEFAULT 'manual',  -- manual | scheduled | pre-restore
  schedule_id  INTEGER,
  note         TEXT,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tr_backups_instance ON terraria_backups (instance_id, created_at DESC);

CREATE TABLE IF NOT EXISTS terraria_schedules (
  id            SERIAL PRIMARY KEY,
  instance_id   INTEGER      NOT NULL REFERENCES terraria_instances(id) ON DELETE CASCADE,
  name          VARCHAR(100) NOT NULL,
  cron          VARCHAR(100) NOT NULL,
  action        VARCHAR(20)  NOT NULL,                  -- backup | restart | start | stop | command
  command       TEXT,
  scope         VARCHAR(10)  NOT NULL DEFAULT 'world',
  keep          INTEGER      NOT NULL DEFAULT 7,
  warn_minutes  INTEGER      NOT NULL DEFAULT 5,
  only_if_online BOOLEAN     NOT NULL DEFAULT FALSE,
  enabled       BOOLEAN      NOT NULL DEFAULT TRUE,
  last_run_at   TIMESTAMPTZ,
  last_status   VARCHAR(10),
  last_message  TEXT,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tr_schedules_instance ON terraria_schedules (instance_id);
