-- Utakmice izvan turnira: organizator zove poznate (po imenu ili poveznicom) i nepoznate
-- igrače koji su trenutno dostupni u okolici.

-- Dostupnost za igru vrijedi do isteka (najviše 12 sati), a lokacija se sprema zaokružena
-- na 0,01° (oko 1 km). Drugima se nikad ne pokazuje, samo približna udaljenost.
ALTER TABLE users
  ADD COLUMN available_until timestamptz,
  ADD COLUMN avail_lat numeric(5,2) CHECK (avail_lat BETWEEN -90 AND 90),
  ADD COLUMN avail_lng numeric(5,2) CHECK (avail_lng BETWEEN -180 AND 180),
  -- Smije li ga se naći pretragom po imenu i pozvati izravno.
  ADD COLUMN invitable boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT users_available_needs_location
    CHECK (available_until IS NULL OR (avail_lat IS NOT NULL AND avail_lng IS NOT NULL));
CREATE INDEX users_available_idx ON users(available_until) WHERE available_until IS NOT NULL;

CREATE TABLE games (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizer_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title          text NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 80),
  sport          text NOT NULL DEFAULT 'nogomet' CHECK (length(sport) <= 40),
  starts_at      timestamptz NOT NULL,
  duration_min   int NOT NULL DEFAULT 90 CHECK (duration_min BETWEEN 15 AND 300),
  place          text NOT NULL CHECK (length(btrim(place)) BETWEEN 2 AND 200),
  -- Zaokruženo kao i dostupnost; služi za "u okolici" i udaljenost.
  lat            numeric(5,2) CHECK (lat BETWEEN -90 AND 90),
  lng            numeric(5,2) CHECK (lng BETWEEN -180 AND 180),
  players_needed int NOT NULL CHECK (players_needed BETWEEN 1 AND 30),
  note           text CHECK (note IS NULL OR length(note) <= 500),
  -- Vide je i dostupni igrači u okolici, pa se mogu i sami javiti.
  open_nearby    boolean NOT NULL DEFAULT true,
  status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cancelled')),
  share_token    text NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(16), 'hex'),
  -- Koliko je puta poziv poslan dostupnima u okolici (ograničeno, da se ne spama).
  nearby_sends   int NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK ((lat IS NULL) = (lng IS NULL))
);
CREATE INDEX games_open_starts_idx ON games(starts_at) WHERE status = 'open';
CREATE INDEX games_organizer_idx ON games(organizer_id, created_at DESC);

CREATE TABLE game_players (
  game_id      uuid NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       text NOT NULL CHECK (status IN ('invited', 'accepted', 'declined')),
  -- direct = po imenu, nearby = poziv dostupnima u okolici, link = poveznica, self = javio se sam
  source       text NOT NULL CHECK (source IN ('direct', 'nearby', 'link', 'self')),
  invited_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  PRIMARY KEY (game_id, user_id)
);
CREATE INDEX game_players_user_idx ON game_players(user_id);
