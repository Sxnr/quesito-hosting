-- Estadísticas por servidor y por día (para el calendario de encendido
-- y el ranking de consumo). Se suma un minuto cada vez que se mide.
CREATE TABLE IF NOT EXISTS server_daily (
  day         DATE    NOT NULL,
  kind        TEXT    NOT NULL,        -- host | minecraft | terraria | teamspeak | bot
  server_id   INTEGER NOT NULL,        -- 0 para el host
  name        TEXT    NOT NULL DEFAULT '',
  samples     INTEGER NOT NULL DEFAULT 0,  -- minutos medidos (panel encendido)
  online_min  INTEGER NOT NULL DEFAULT 0,  -- minutos que el servidor estuvo encendido
  cpu_sum     REAL    NOT NULL DEFAULT 0,  -- suma de % de CPU (de un núcleo) cuando estaba encendido
  ram_sum     REAL    NOT NULL DEFAULT 0,  -- suma de MB de RAM cuando estaba encendido
  players_max INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind, server_id)
);
CREATE INDEX IF NOT EXISTS idx_server_daily_server ON server_daily (kind, server_id, day DESC);
