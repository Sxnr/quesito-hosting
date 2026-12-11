-- =========================================================
-- Permisos por servidor (amigos) + estado del aviso de cambios
-- =========================================================

-- Qué puede hacer un usuario no-admin en cada servidor.
--   view    → verlo, ver la consola
--   operate → + encender/apagar/reiniciar y mandar comandos
--   manage  → + configuración, backups, tareas y mundos
--   files   → + administrador de archivos, subir plugins/mods, actualizar bots
CREATE TABLE IF NOT EXISTS server_permissions (
  user_id    INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game       VARCHAR(20) NOT NULL CHECK (game IN ('minecraft', 'terraria', 'bot')),
  server_id  INTEGER     NOT NULL,
  level      VARCHAR(20) NOT NULL CHECK (level IN ('view', 'operate', 'manage', 'files')),
  granted_by INTEGER     REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, game, server_id)
);

CREATE INDEX IF NOT EXISTS idx_server_permissions_server ON server_permissions (game, server_id);

-- Valores sueltos del panel (p. ej. último commit avisado en Discord)
CREATE TABLE IF NOT EXISTS panel_state (
  key        VARCHAR(100) PRIMARY KEY,
  value      TEXT         NOT NULL,
  updated_at TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
