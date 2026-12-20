-- =========================================================
-- Estabilidad: apagado por inactividad, encender al entrar,
-- crasheos explicados, arranque seguro, backup antes de cambios
-- e historial de la consola
-- =========================================================

ALTER TABLE minecraft_instances ADD COLUMN IF NOT EXISTS idle_shutdown_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE minecraft_instances ADD COLUMN IF NOT EXISTS wake_on_join BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE minecraft_instances ADD COLUMN IF NOT EXISTS safe_start BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE minecraft_instances ADD COLUMN IF NOT EXISTS backup_before_changes BOOLEAN NOT NULL DEFAULT FALSE;
-- Mods/plugins que había la última vez que encendió bien
ALTER TABLE minecraft_instances ADD COLUMN IF NOT EXISTS last_good_addons JSONB;
-- Lo que desactivó el arranque seguro (para poder reactivarlo)
ALTER TABLE minecraft_instances ADD COLUMN IF NOT EXISTS safe_mode JSONB;

CREATE TABLE IF NOT EXISTS minecraft_crashes (
  id            SERIAL PRIMARY KEY,
  instance_id   INTEGER      NOT NULL REFERENCES minecraft_instances(id) ON DELETE CASCADE,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  exit_code     VARCHAR(20),
  during_start  BOOLEAN      NOT NULL DEFAULT FALSE,
  kind          VARCHAR(30)  NOT NULL,
  title         TEXT         NOT NULL,
  explanation   TEXT         NOT NULL,
  advice        TEXT[]       NOT NULL DEFAULT '{}',
  culprit       TEXT,
  culprit_file  TEXT,
  excerpt       TEXT[]       NOT NULL DEFAULT '{}',
  crash_report  TEXT,
  seen          BOOLEAN      NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS idx_mc_crashes_instance ON minecraft_crashes (instance_id, created_at DESC);

CREATE TABLE IF NOT EXISTS minecraft_console_history (
  id           BIGSERIAL PRIMARY KEY,
  instance_id  INTEGER      NOT NULL REFERENCES minecraft_instances(id) ON DELETE CASCADE,
  user_id      INTEGER,
  username     VARCHAR(100),
  command      TEXT         NOT NULL,
  created_at   TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_mc_console_history ON minecraft_console_history (instance_id, id DESC);
