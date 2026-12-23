-- Campanita de avisos del panel
CREATE TABLE IF NOT EXISTS notifications (
  id         BIGSERIAL PRIMARY KEY,
  kind       TEXT        NOT NULL,              -- mc_crash, backup, update, weekly…
  level      TEXT        NOT NULL DEFAULT 'info', -- alert | resolved | info
  title      TEXT        NOT NULL,
  body       TEXT        NOT NULL DEFAULT '',
  link       TEXT,                              -- a dónde lleva en el panel
  game       TEXT,                              -- si es de un servidor: minecraft | terraria | teamspeak | bot
  server_id  INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications (created_at DESC);

-- Qué avisos ya leyó cada usuario
CREATE TABLE IF NOT EXISTS notification_reads (
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  notification_id BIGINT  NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, notification_id)
);
