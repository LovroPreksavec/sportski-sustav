-- Turnir koji vodi obični korisnik, formati natjecanja i preglednost.
--
-- Tri stvari koje idu zajedno:
--  1) Vlasnik turnira (owner_id): tko je turnir stvorio, vodi ga kao organizator – ali samo njega.
--     Globalna uloga korisnika se time ne mijenja; ostaje 'viewer' i na tuđim natjecanjima gleda.
--  2) Format: liga (svatko protiv svakoga), eliminacija (tko izgubi ispada, uz utakmicu za 3. mjesto)
--     i kombinacija (ligaška faza iz koje najbolji prelaze u eliminaciju – kao novi format Lige prvaka).
--  3) Preglednost: javno, privatno ili preko poveznice (tajni token u adresi).

-- --- 1) Vlasnik turnira ---
ALTER TABLE leagues ADD COLUMN owner_id uuid REFERENCES users(id) ON DELETE SET NULL;
-- Postojeća natjecanja pripisujemo prvom organizatoru, da i dalje imaju voditelja.
UPDATE leagues SET owner_id = (
  SELECT id FROM users WHERE role = 'organizer' AND deleted_at IS NULL ORDER BY created_at LIMIT 1
) WHERE owner_id IS NULL;
CREATE INDEX leagues_owner_idx ON leagues(owner_id) WHERE owner_id IS NOT NULL;

-- --- 2) Format natjecanja ---
ALTER TABLE leagues
  ADD COLUMN format text NOT NULL DEFAULT 'league' CHECK (format IN ('league', 'knockout', 'hybrid')),
  -- Eliminacija: igra li se utakmica za 3. mjesto (gubitnici polufinala).
  ADD COLUMN third_place boolean NOT NULL DEFAULT true,
  -- Kombinacija: koliko utakmica svaka ekipa igra u ligaškoj fazi i koliko ih najboljih ide dalje.
  ADD COLUMN league_matches  int CHECK (league_matches IS NULL OR league_matches BETWEEN 1 AND 30),
  ADD COLUMN knockout_teams  int CHECK (knockout_teams IS NULL OR knockout_teams BETWEEN 2 AND 64);

-- --- 3) Preglednost ---
ALTER TABLE leagues
  ADD COLUMN visibility  text NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'private', 'link')),
  -- Tajni token za dijeljenje poveznicom; vidi ga samo voditelj turnira.
  ADD COLUMN share_token text NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(16), 'hex');

-- --- Utakmice: faza, mjesto u ždrijebu i put pobjednika ---
--
-- U eliminaciji se parovi znaju tek kad prethodno kolo završi, pa utakmica smije biti bez ekipa:
-- umjesto ekipe stoji izvor (pobjednik/gubitnik ranije utakmice) ili nositelj iz ligaške faze.
ALTER TABLE matches
  ALTER COLUMN home_team_id DROP NOT NULL,
  ALTER COLUMN away_team_id DROP NOT NULL;

ALTER TABLE matches
  ADD COLUMN phase text NOT NULL DEFAULT 'league' CHECK (phase IN ('league', 'knockout', 'third_place')),
  -- Dubina u ždrijebu: 1 = prvo kolo eliminacije, zadnje kolo = finale.
  ADD COLUMN bracket_round int CHECK (bracket_round IS NULL OR bracket_round > 0),
  ADD COLUMN slot          int CHECK (slot IS NULL OR slot >= 0),
  ADD COLUMN label         text,                 -- 'Finale', 'Polufinale', 'Za 3. mjesto'…
  -- Odakle stižu ekipe: pobjednik/gubitnik ranije utakmice…
  ADD COLUMN home_source_id   uuid REFERENCES matches(id) ON DELETE CASCADE,
  ADD COLUMN away_source_id   uuid REFERENCES matches(id) ON DELETE CASCADE,
  ADD COLUMN home_source_role text CHECK (home_source_role IN ('winner', 'loser')),
  ADD COLUMN away_source_role text CHECK (away_source_role IN ('winner', 'loser')),
  -- …ili nositelj iz ligaške faze (1 = prvi na tablici).
  ADD COLUMN home_seed int CHECK (home_seed IS NULL OR home_seed > 0),
  ADD COLUMN away_seed int CHECK (away_seed IS NULL OR away_seed > 0),
  -- Jedanaesterci: u eliminaciji netko mora proći dalje.
  ADD COLUMN home_pens int CHECK (home_pens IS NULL OR home_pens >= 0),
  ADD COLUMN away_pens int CHECK (away_pens IS NULL OR away_pens >= 0),
  ADD CONSTRAINT matches_pens_both CHECK ((home_pens IS NULL) = (away_pens IS NULL));

CREATE INDEX matches_home_source_idx ON matches(home_source_id) WHERE home_source_id IS NOT NULL;
CREATE INDEX matches_away_source_idx ON matches(away_source_id) WHERE away_source_id IS NOT NULL;
CREATE INDEX matches_phase_idx ON matches(league_id, phase, bracket_round, slot);
