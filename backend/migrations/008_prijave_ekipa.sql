-- Prijava ekipe na turnir + sastav ekipe i formacija.
--
-- Tijek: korisnik prijavi ekipu na ligu (uz popis igrača i, ako se naplaćuje kotizacija,
-- priloženu potvrdu uplate) -> ekipa odmah nastaje i prijavitelj postaje njezin kapetan,
-- pa može slagati sastav. Organizator zatim provjeri uplatu i prihvati prijavu,
-- čime ekipa ulazi u ligu (league_teams).

-- Format ekipe: koliko igrača je u polju i igra li se s vratarom (10+1 nogomet, 5+1 mali nogomet, 5+0 košarka).
ALTER TABLE leagues
  ADD COLUMN outfield_players int NOT NULL DEFAULT 10 CHECK (outfield_players BETWEEN 1 AND 10),
  ADD COLUMN has_goalkeeper   boolean NOT NULL DEFAULT true;

-- Linije u kojima igrač igra; iz njih se računa formacija (npr. 4-3-3 = 4 obrane, 3 vezna, 3 napadača).
CREATE TYPE player_position AS ENUM ('GK', 'DEF', 'MID', 'FWD');

CREATE TABLE players (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id       uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name          text NOT NULL CHECK (length(btrim(name)) >= 2),
  position      player_position NOT NULL DEFAULT 'MID',
  shirt_number  int CHECK (shirt_number BETWEEN 1 AND 99),
  starter       boolean NOT NULL DEFAULT true,    -- u prvoj postavi (formacija se računa iz prve postave)
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX players_team_idx ON players(team_id);
-- Broj na dresu je jedinstven unutar ekipe, ali nije obavezan.
CREATE UNIQUE INDEX players_team_shirt_idx ON players(team_id, shirt_number) WHERE shirt_number IS NOT NULL;

CREATE TABLE team_applications (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  league_id     uuid NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  team_id       uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  applicant_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contact_phone text,
  note          text,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  decision_note text,
  decided_at    timestamptz,
  decided_by    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (league_id, team_id)                     -- ista ekipa se na istu ligu prijavljuje jednom
);
CREATE INDEX team_applications_league_idx ON team_applications(league_id, status);
CREATE INDEX team_applications_applicant_idx ON team_applications(applicant_id);

-- Potvrda uplate kotizacije (skenirana uplatnica ili PDF naloga).
-- Sadržaj stoji u bazi: jedan backup pokriva i dokumente, a nema zasebnog spremišta za podesiti.
CREATE TABLE application_documents (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL REFERENCES team_applications(id) ON DELETE CASCADE,
  filename       text NOT NULL,
  mime_type      text NOT NULL,
  size_bytes     int NOT NULL CHECK (size_bytes > 0),
  content        bytea NOT NULL,
  uploaded_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX application_documents_app_idx ON application_documents(application_id);
