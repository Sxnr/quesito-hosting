-- Preferencias de cada usuario (por ejemplo, los widgets de su dashboard)
CREATE TABLE IF NOT EXISTS user_prefs (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key        TEXT    NOT NULL,
  value      JSONB   NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, key)
);
