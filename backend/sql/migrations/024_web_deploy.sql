-- Sitios web: publicar desde GitHub con cada push
ALTER TABLE web_sites ADD COLUMN IF NOT EXISTS deploy_secret_enc TEXT;
ALTER TABLE web_sites ADD COLUMN IF NOT EXISTS deploy_branch     TEXT;
ALTER TABLE web_sites ADD COLUMN IF NOT EXISTS build_command     TEXT;
ALTER TABLE web_sites ADD COLUMN IF NOT EXISTS publish_dir       TEXT;

-- Historial de publicaciones (lo que pasó en cada una)
CREATE TABLE IF NOT EXISTS web_deploys (
  id          SERIAL      PRIMARY KEY,
  site_id     INT         NOT NULL REFERENCES web_sites(id) ON DELETE CASCADE,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  trigger     TEXT        NOT NULL,
  by_user     TEXT,
  commit      TEXT,
  message     TEXT,
  status      TEXT        NOT NULL DEFAULT 'running',
  output      TEXT
);
CREATE INDEX IF NOT EXISTS web_deploys_site_idx ON web_deploys (site_id, id DESC);
