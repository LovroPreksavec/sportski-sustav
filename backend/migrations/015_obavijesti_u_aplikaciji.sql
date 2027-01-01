-- Obavijesti u aplikaciji (zvonce): sve što ide pushom spremi se i ovdje,
-- pa se može pročitati i kad push nije stigao (web, isključene obavijesti, ugašen mobitel).
CREATE TABLE notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL,
  title      text NOT NULL,
  body       text NOT NULL DEFAULT '',
  -- Kamo vodi dodir na obavijest, kao putanja web aplikacije (npr. /lige/<id>); mobitel je prevodi u ekran.
  link       text,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at    timestamptz
);
CREATE INDEX notifications_user_idx ON notifications(user_id, created_at DESC);
CREATE INDEX notifications_unread_idx ON notifications(user_id) WHERE read_at IS NULL;
