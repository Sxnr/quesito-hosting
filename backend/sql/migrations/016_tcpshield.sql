-- =========================================================
-- TCPShield (opcional, por servidor de Minecraft Java)
-- Si tiene destino, el dominio del servidor se publica como
-- CNAME hacia TCPShield (en vez de A + SRV a la IP de casa) y
-- TCPShield reenvía a los jugadores al origen IP:puerto.
-- =========================================================

ALTER TABLE minecraft_instances ADD COLUMN IF NOT EXISTS tcpshield_target VARCHAR(255);
