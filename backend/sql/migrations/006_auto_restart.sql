-- =========================================================
-- Reinicio automático cuando un servidor se cae solo
-- =========================================================
ALTER TABLE minecraft_instances ADD COLUMN IF NOT EXISTS auto_restart BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE terraria_instances  ADD COLUMN IF NOT EXISTS auto_restart BOOLEAN NOT NULL DEFAULT FALSE;
