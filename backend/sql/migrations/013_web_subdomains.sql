-- =========================================================
-- Web Hosting: subdominio automático (misitio.<MC_DOMAIN>)
-- =========================================================

ALTER TABLE web_sites ADD COLUMN IF NOT EXISTS subdomain   VARCHAR(63);
ALTER TABLE web_sites ADD COLUMN IF NOT EXISTS dns_created BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS idx_web_sites_subdomain ON web_sites (subdomain) WHERE subdomain IS NOT NULL;
