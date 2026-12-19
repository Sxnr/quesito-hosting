-- =========================================================
-- Red de servidores (proxy Velocity)
-- Cada fila conecta un servidor de Minecraft (backend) a un
-- proxy. Un servidor solo puede estar en una red a la vez.
-- server_key: nombre dentro del proxy (/server <server_key>)
-- position:   orden en "try" (el primero es donde entran)
-- =========================================================

CREATE TABLE IF NOT EXISTS minecraft_proxy_links (
  proxy_id    INTEGER     NOT NULL REFERENCES minecraft_instances(id) ON DELETE CASCADE,
  backend_id  INTEGER     NOT NULL UNIQUE REFERENCES minecraft_instances(id) ON DELETE CASCADE,
  server_key  VARCHAR(32) NOT NULL,
  position    INTEGER     NOT NULL DEFAULT 0,
  -- Valores que tenía antes de entrar a la red (se restauran al salir)
  prev_online_mode VARCHAR(10),
  prev_server_ip   VARCHAR(100),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (proxy_id, backend_id),
  UNIQUE (proxy_id, server_key)
);
