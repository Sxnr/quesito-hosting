-- Pruebas de velocidad de internet (a mano o programadas)
CREATE TABLE IF NOT EXISTS speedtests (
  id        BIGSERIAL PRIMARY KEY,
  ts        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ping_ms   REAL,
  down_mbps REAL,
  up_mbps   REAL,
  source    TEXT NOT NULL DEFAULT 'manual',   -- manual | scheduled
  error     TEXT
);
CREATE INDEX IF NOT EXISTS idx_speedtests_ts ON speedtests (ts DESC);
