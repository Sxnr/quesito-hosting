-- =========================================================
-- Limpieza: tunnel_address era la dirección de playit.gg.
-- Playit ya no existe en el panel (Minecraft usa IP pública +
-- dominio propio), y la dirección se calcula al vuelo
-- (network_address), así que la columna sobra.
-- =========================================================

ALTER TABLE minecraft_instances DROP COLUMN IF EXISTS tunnel_address;
