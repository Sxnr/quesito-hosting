-- Sesiones abiertas (para verlas y cerrarlas a distancia)
CREATE TABLE IF NOT EXISTS sessions (
  id          TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at  TIMESTAMPTZ NOT NULL,
  ip          TEXT,
  network     TEXT,                -- IP recortada (/24 o /48): "la misma red"
  device      TEXT,                -- "Firefox en Windows"
  user_agent  TEXT,
  revoked_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id, created_at DESC);

-- Avisos de la campanita para una sola persona (p. ej. "entraron a tu cuenta")
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id) WHERE user_id IS NOT NULL;
