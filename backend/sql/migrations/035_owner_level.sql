-- Nivel "owner" (Dueño): puede todo sobre ese servidor o bot.
-- Se quita la restricción vieja de "level" (tenga el nombre que tenga) y se pone la nueva.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'server_permissions'::regclass AND contype = 'c'
              AND pg_get_constraintdef(oid) ILIKE '%level%'
  LOOP
    EXECUTE format('ALTER TABLE server_permissions DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;
ALTER TABLE server_permissions ADD CONSTRAINT server_permissions_level_check
  CHECK (level IN ('view', 'operate', 'manage', 'files', 'owner'));
