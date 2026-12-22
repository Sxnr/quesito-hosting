-- Verificación de backups y copia fuera de casa
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['minecraft_backups', 'terraria_backups', 'teamspeak_backups', 'bot_backups'] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS sha256      TEXT', t);
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ', t);
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS verify_ok   BOOLEAN', t);
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS verify_msg  TEXT', t);
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS offsite_at  TIMESTAMPTZ', t);
  END LOOP;
END $$;

-- Ajustes sueltos del panel (clave → JSON). Los secretos van cifrados.
CREATE TABLE IF NOT EXISTS panel_kv (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
