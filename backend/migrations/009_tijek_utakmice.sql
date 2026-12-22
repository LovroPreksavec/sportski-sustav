-- Tijek utakmice (golovi i asistencije) + sezone natjecanja.
--
-- Dvije povezane stvari:
--  1) Turniri se ponavljaju iz godine u godinu. Da bi se statistika igrača mogla čitati "kroz godine",
--     svako izdanje turnira je zasebna liga, a sva izdanja istog turnira vezana su na isti ciklus
--     (league_series) i razlikuju se sezonom (season). Statistika igrača je tada zbroj po izdanjima,
--     a prošlogodišnji turnir je jednostavno izdanje s manjom sezonom.
--  2) Organizator bilježi tijek utakmice: tko je zabio i (ako se asistencije bilježe) tko je asistirao.
--     Iz tih zapisa se računa i rezultat, pa tablica lige ostaje usklađena s onim što je upisano.

-- Ciklus natjecanja: "Školska liga", "Ulični turnir"… Izdanja su lige s istim series_id.
CREATE TABLE league_series (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL UNIQUE CHECK (length(btrim(name)) >= 2),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE leagues
  ADD COLUMN series_id    uuid REFERENCES league_series(id) ON DELETE SET NULL,
  -- Godina izdanja; za natjecanja preko prijelaza godine upiše se godina početka, a season_label npr. '2026/27'.
  ADD COLUMN season       int NOT NULL DEFAULT (EXTRACT(YEAR FROM now()))::int CHECK (season BETWEEN 1900 AND 2200),
  ADD COLUMN season_label text,
  -- Bilježe li se asistencije. Na školskim/uličnim turnirima se često ne prate, pa se tada ni ne nude.
  ADD COLUMN track_assists boolean NOT NULL DEFAULT true;

-- Postojeće lige dobivaju godinu u kojoj su stvorene.
UPDATE leagues SET season = (EXTRACT(YEAR FROM created_at))::int;

-- Isti turnir ima najviše jedno izdanje po sezoni.
CREATE UNIQUE INDEX leagues_series_season_idx ON leagues(series_id, season) WHERE series_id IS NOT NULL;

-- 'own_goal' = autogol: pripisuje se protivničkoj ekipi (team_id), a strijelac je igrač druge ekipe.
CREATE TYPE match_event_type AS ENUM ('goal', 'own_goal');

CREATE TABLE match_events (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id         uuid NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  -- Ekipa kojoj gol ulazi u rezultat (kod autogola to je protivnik strijelca).
  team_id          uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  type             match_event_type NOT NULL DEFAULT 'goal',
  -- Igrač ostaje poznat i ako ga kapetan kasnije makne iz sastava: ime se prepisuje u zapis.
  player_id        uuid REFERENCES players(id) ON DELETE SET NULL,
  player_name      text,
  assist_player_id uuid REFERENCES players(id) ON DELETE SET NULL,
  assist_name      text,
  minute           int CHECK (minute BETWEEN 0 AND 200),
  note             text,
  created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  -- Asistencija ide uz pogodak i nije vlastiti gol strijelcu; autogol nema asistenciju.
  CONSTRAINT match_events_assist_not_scorer CHECK (assist_player_id IS NULL OR assist_player_id <> player_id),
  CONSTRAINT match_events_own_goal_no_assist CHECK (type = 'goal' OR (assist_player_id IS NULL AND assist_name IS NULL))
);
CREATE INDEX match_events_match_idx  ON match_events(match_id, minute NULLS LAST, created_at);
CREATE INDEX match_events_player_idx ON match_events(player_id) WHERE player_id IS NOT NULL;
CREATE INDEX match_events_assist_idx ON match_events(assist_player_id) WHERE assist_player_id IS NOT NULL;
