-- Servidores que estaban encendidos cuando el panel se apagó (reinicio,
-- actualización o apagado del equipo). Al volver, el panel los prende
-- solos y vacía la tabla.
CREATE TABLE IF NOT EXISTS resume_on_boot (
  game       TEXT    NOT NULL,
  server_id  INTEGER NOT NULL,
  saved_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (game, server_id)
);
