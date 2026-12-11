-- =========================================================
-- Cómo se arranca cada instancia (necesario para modpacks)
--   launch_type:   'jar' | 'args' | 'install'  (NULL = flujo clásico:
--                  server.jar descargado por el panel)
--   launch_target: ruta RELATIVA a la carpeta del servidor
--   java_path:     ejecutable de Java a usar (NULL = automático)
--   source:        'download' (creada por el panel) | 'import'
-- =========================================================
ALTER TABLE minecraft_instances
  ADD COLUMN IF NOT EXISTS launch_type   VARCHAR(20),
  ADD COLUMN IF NOT EXISTS launch_target TEXT,
  ADD COLUMN IF NOT EXISTS java_path     TEXT,
  ADD COLUMN IF NOT EXISTS loader_version VARCHAR(50),
  ADD COLUMN IF NOT EXISTS source        VARCHAR(20) NOT NULL DEFAULT 'download';
