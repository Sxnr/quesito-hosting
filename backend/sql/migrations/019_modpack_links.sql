-- =========================================================
-- Pack de mods para amigos: enlaces de descarga firmados.
-- Subir modpack_link_rev invalida todos los enlaces anteriores.
-- =========================================================

ALTER TABLE minecraft_instances ADD COLUMN IF NOT EXISTS modpack_link_rev INTEGER NOT NULL DEFAULT 0;
