-- Consola SQL: historial de consultas por instancia
CREATE TABLE IF NOT EXISTS db_query_history (
  id          SERIAL      PRIMARY KEY,
  instance_id INT         NOT NULL REFERENCES database_instances(id) ON DELETE CASCADE,
  user_id     INT,
  username    TEXT,
  database    TEXT,
  sql         TEXT        NOT NULL,
  ok          BOOLEAN     NOT NULL,
  rows        INT,
  duration_ms INT,
  error       TEXT,
  starred     BOOLEAN     NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS db_query_history_inst_idx ON db_query_history (instance_id, id DESC);
