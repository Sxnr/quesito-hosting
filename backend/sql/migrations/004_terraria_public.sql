-- =========================================================
-- Servidores de Terraria + opción "mostrar en la página pública"
-- =========================================================

CREATE TABLE IF NOT EXISTS terraria_instances (
  id            SERIAL PRIMARY KEY,
  name          VARCHAR(100) NOT NULL,
  description   TEXT,
  flavor        VARCHAR(20)  NOT NULL DEFAULT 'vanilla',   -- vanilla | tshock
  version       VARCHAR(50)  NOT NULL,                     -- 1462 (vanilla) o v5.2.4 (tshock)
  port          INTEGER      NOT NULL UNIQUE,
  max_players   INTEGER      NOT NULL DEFAULT 8,
  password      TEXT,
  world_name    VARCHAR(100) NOT NULL DEFAULT 'Mundo',
  world_size    SMALLINT     NOT NULL DEFAULT 2,           -- 1 pequeño · 2 mediano · 3 grande
  difficulty    SMALLINT     NOT NULL DEFAULT 0,           -- 0 clásico · 1 experto · 2 maestro · 3 viaje
  seed          VARCHAR(100),
  motd          TEXT,
  folder_name   VARCHAR(150) NOT NULL UNIQUE,
  subdomain     VARCHAR(63)  UNIQUE,
  dns_created   BOOLEAN      NOT NULL DEFAULT FALSE,
  public_listed BOOLEAN      NOT NULL DEFAULT FALSE,
  installed     BOOLEAN      NOT NULL DEFAULT FALSE,
  last_status   VARCHAR(20)  NOT NULL DEFAULT 'offline',
  created_by    INTEGER      REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

ALTER TABLE minecraft_instances
  ADD COLUMN IF NOT EXISTS public_listed BOOLEAN NOT NULL DEFAULT FALSE;
