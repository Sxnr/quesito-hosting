-- Solicitudes de mods/plugins de los amigos
CREATE TABLE IF NOT EXISTS mod_requests (
  id          BIGSERIAL PRIMARY KEY,
  server_id   INTEGER NOT NULL,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  username    TEXT,
  source      TEXT NOT NULL,              -- modrinth | hangar
  project_id  TEXT NOT NULL,
  title       TEXT NOT NULL,
  icon        TEXT,
  url         TEXT,
  note        TEXT,
  status      TEXT NOT NULL DEFAULT 'pending',   -- pending | installed | rejected
  reply       TEXT,
  decided_by  TEXT,
  decided_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_mod_requests_status ON mod_requests (status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_mod_requests_pending ON mod_requests (server_id, source, project_id) WHERE status = 'pending';

-- Chat del panel
CREATE TABLE IF NOT EXISTS chat_messages (
  id          BIGSERIAL PRIMARY KEY,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  username    TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_chat_created ON chat_messages (id DESC);
