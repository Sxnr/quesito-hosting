-- Variables secretas compartidas entre bots (valor cifrado con PANEL_SECRET_KEY)
CREATE TABLE IF NOT EXISTS shared_secrets (
  id          SERIAL      PRIMARY KEY,
  name        TEXT        NOT NULL UNIQUE,
  value_enc   TEXT        NOT NULL,
  description TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
