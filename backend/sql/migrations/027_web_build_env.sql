-- Variables para el build de cada sitio (por ejemplo VITE_SUPABASE_URL), cifradas
ALTER TABLE web_sites ADD COLUMN IF NOT EXISTS build_env_enc TEXT;
