-- =========================================================
-- Registro de auditoría: quién hizo qué desde el panel
-- (toda petición que cambia algo, con su resultado)
-- =========================================================

CREATE TABLE IF NOT EXISTS audit_log (
  id          BIGSERIAL    PRIMARY KEY,
  at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  user_id     INTEGER      REFERENCES users(id) ON DELETE SET NULL,
  username    VARCHAR(100),
  ip          VARCHAR(64),
  method      VARCHAR(8)   NOT NULL,
  route       VARCHAR(200) NOT NULL,
  target_kind VARCHAR(30),
  target_id   INTEGER,
  target_name VARCHAR(200),
  title       TEXT         NOT NULL,
  detail      TEXT,
  status      SMALLINT     NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_log_at ON audit_log (at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_user ON audit_log (user_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_log_target ON audit_log (target_kind, target_id, at DESC);
