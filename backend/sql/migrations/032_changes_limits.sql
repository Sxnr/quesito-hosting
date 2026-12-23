-- Bitácora de cambios de ajustes (con deshacer)
CREATE TABLE IF NOT EXISTS change_log (
  id         BIGSERIAL PRIMARY KEY,
  at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  username   TEXT,
  area       TEXT NOT NULL,
  target     TEXT NOT NULL DEFAULT '',
  label      TEXT NOT NULL,
  before     JSONB,
  after      JSONB,
  undo_of    BIGINT REFERENCES change_log(id) ON DELETE SET NULL,
  undone_at  TIMESTAMPTZ,
  undone_by  TEXT
);
CREATE INDEX IF NOT EXISTS idx_change_log_at ON change_log (at DESC);

-- Límites de CPU y RAM por servidor
CREATE TABLE IF NOT EXISTS server_limits (
  kind         TEXT    NOT NULL,
  server_id    INTEGER NOT NULL,
  cores        TEXT,                       -- ej. "0-3" o "2,3"; NULL = todos
  low_priority BOOLEAN NOT NULL DEFAULT FALSE,
  max_ram_mb   INTEGER,                    -- NULL = sin vigilar
  ram_action   TEXT    NOT NULL DEFAULT 'warn',  -- warn | restart
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (kind, server_id)
);
