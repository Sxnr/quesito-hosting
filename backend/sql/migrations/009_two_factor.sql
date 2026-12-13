-- =========================================================
-- Verificación en dos pasos (TOTP) por usuario
-- =========================================================
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret    TEXT;                       -- cifrado (enc:v1:…)
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled   BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_last_step BIGINT  NOT NULL DEFAULT 0;  -- evita reusar un código
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_recovery  TEXT[];                     -- sha256 de los códigos de recuperación
