-- =========================================================
-- Servidores de voz TeamSpeak 3
-- =========================================================

CREATE TABLE IF NOT EXISTS teamspeak_instances (
  id             SERIAL PRIMARY KEY,
  name           VARCHAR(100) NOT NULL,
  description    TEXT,
  version        VARCHAR(30)  NOT NULL,
  voice_port     INTEGER      NOT NULL UNIQUE,   -- UDP, para los clientes
  file_port      INTEGER      NOT NULL UNIQUE,   -- TCP, transferencia de archivos
  query_port     INTEGER      NOT NULL UNIQUE,   -- TCP, solo 127.0.0.1 (el panel)
  max_clients    INTEGER      NOT NULL DEFAULT 32,
  password       TEXT,
  welcome        TEXT,
  query_password TEXT         NOT NULL,          -- generada por el panel, nunca sale al navegador
  admin_token    TEXT,                           -- llave "Server Admin"
  folder_name    VARCHAR(150) NOT NULL UNIQUE,
  subdomain      VARCHAR(63)  UNIQUE,
  dns_created    BOOLEAN      NOT NULL DEFAULT FALSE,
  public_listed  BOOLEAN      NOT NULL DEFAULT FALSE,
  auto_restart   BOOLEAN      NOT NULL DEFAULT FALSE,
  installed      BOOLEAN      NOT NULL DEFAULT FALSE,
  last_status    VARCHAR(20)  NOT NULL DEFAULT 'offline',
  created_by     INTEGER      REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- Los amigos también pueden recibir permisos sobre servidores de TeamSpeak
ALTER TABLE server_permissions DROP CONSTRAINT IF EXISTS server_permissions_game_check;
ALTER TABLE server_permissions ADD CONSTRAINT server_permissions_game_check
  CHECK (game IN ('minecraft', 'terraria', 'bot', 'teamspeak'));
