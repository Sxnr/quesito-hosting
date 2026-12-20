-- Juegos que vienen: cada usuario puede marcar "Me interesa"
CREATE TABLE IF NOT EXISTS game_wishes (
  user_id    INT         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game       TEXT        NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, game)
);
CREATE INDEX IF NOT EXISTS game_wishes_game_idx ON game_wishes (game);
