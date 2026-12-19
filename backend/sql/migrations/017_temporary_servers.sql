-- =========================================================
-- Servidores temporales y clones
-- expires_at: si tiene fecha, el panel borra el servidor al vencer
--             (sirve para probar un plugin o una versión sin dejar basura)
-- cloned_from: de qué servidor se copió (solo informativo)
-- =========================================================

ALTER TABLE minecraft_instances ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
ALTER TABLE minecraft_instances ADD COLUMN IF NOT EXISTS cloned_from INTEGER;
CREATE INDEX IF NOT EXISTS idx_mc_instances_expires ON minecraft_instances (expires_at) WHERE expires_at IS NOT NULL;
