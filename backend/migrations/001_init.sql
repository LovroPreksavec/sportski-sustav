-- Sportski sustav: početna shema (PostgreSQL 14+)
-- btree_gist omogućuje EXCLUDE constraint koji kombinira "=" i "&&" (preklapanje raspona).
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE user_role AS ENUM ('organizer', 'captain', 'referee');

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  name          text NOT NULL,
  password_hash text NOT NULL,
  role          user_role NOT NULL DEFAULT 'captain',
  push_token    text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE venues (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  kind       text NOT NULL DEFAULT 'teren',       -- teren / dvorana / igralište ...
  location   text,
  qr_token   text NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(16), 'hex'),
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE teams (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL UNIQUE,
  captain_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE leagues (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL,
  sport        text NOT NULL DEFAULT 'nogomet',
  points_win   int NOT NULL DEFAULT 3,
  points_draw  int NOT NULL DEFAULT 1,
  points_loss  int NOT NULL DEFAULT 0,
  rounds       int NOT NULL DEFAULT 1 CHECK (rounds IN (1, 2)),  -- 2 = dvokružni sustav
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'finished')),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE league_teams (
  league_id uuid NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  team_id   uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  PRIMARY KEY (league_id, team_id)
);

CREATE TABLE matches (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  league_id     uuid NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  round         int NOT NULL,
  home_team_id  uuid NOT NULL REFERENCES teams(id),
  away_team_id  uuid NOT NULL REFERENCES teams(id),
  venue_id      uuid REFERENCES venues(id),
  referee_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  starts_at     timestamptz,
  ends_at       timestamptz,
  status        text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'live', 'finished')),
  home_score    int,
  away_score    int,
  result_at     timestamptz,                       -- kada je rezultat zabilježen na uređaju (offline sync)
  CHECK (home_team_id <> away_team_id),
  CHECK ((starts_at IS NULL) = (ends_at IS NULL)),
  CHECK (ends_at IS NULL OR ends_at > starts_at),
  -- Sudac ne može suditi dvije utakmice istovremeno (NULL se ne uspoređuje).
  CONSTRAINT matches_referee_no_overlap EXCLUDE USING gist (
    referee_id WITH =,
    tstzrange(starts_at, ends_at) WITH &&
  ) WHERE (referee_id IS NOT NULL AND starts_at IS NOT NULL)
);
CREATE INDEX matches_league_idx ON matches(league_id);

-- Svaka ekipa može biti u najviše jednoj utakmici u isto vrijeme.
CREATE TABLE team_slots (
  match_id uuid NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  team_id  uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  during   tstzrange NOT NULL,
  PRIMARY KEY (match_id, team_id),
  CONSTRAINT team_slots_no_overlap EXCLUDE USING gist (team_id WITH =, during WITH &&)
);

-- Rezervacije terena. Središnja zaštita od duplog bookinga je ovaj EXCLUDE constraint:
-- ni dvije paralelne transakcije ne mogu spremiti preklapajuće potvrđene termine.
CREATE TABLE bookings (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id   uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id),
  team_id    uuid REFERENCES teams(id) ON DELETE SET NULL,
  match_id   uuid REFERENCES matches(id) ON DELETE CASCADE,
  title      text NOT NULL DEFAULT 'Rezervacija',
  during     tstzrange NOT NULL,
  status     text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT isempty(during) AND lower_inf(during) = false AND upper_inf(during) = false),
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (venue_id WITH =, during WITH &&)
    WHERE (status = 'confirmed')
);
CREATE INDEX bookings_during_idx ON bookings USING gist (during);

CREATE TABLE checkins (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid REFERENCES bookings(id) ON DELETE SET NULL,
  venue_id   uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES users(id),
  at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_id, user_id)
);

CREATE TABLE equipment (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL,
  category   text NOT NULL DEFAULT 'ostalo',
  quantity   int NOT NULL DEFAULT 1 CHECK (quantity >= 0),
  venue_id   uuid REFERENCES venues(id) ON DELETE SET NULL,
  status     text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'damaged', 'retired')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE damage_reports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipment_id uuid NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES users(id),
  description text NOT NULL,
  severity    text NOT NULL DEFAULT 'minor' CHECK (severity IN ('minor', 'major', 'unusable')),
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

-- "Javi mi kad se oslobodi termin": korisnik prati interval na terenu.
CREATE TABLE slot_watches (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  venue_id   uuid NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  during     tstzrange NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Idempotencija za offline sinkronizaciju: svaka operacija s uređaja ima jedinstveni id.
CREATE TABLE processed_ops (
  op_id      text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
