-- Poluvrijeme i sudačka nadoknada.
--
-- Uz početak i kraj utakmice bilježi se kraj prvog i početak drugog poluvremena, pa se zna
-- koja je minuta utakmice (i nadoknada: 45+2). Gol u nadoknadi ima osnovnu minutu (45) i
-- dodanu minutu (2) – tako se ispravno slaže prije gola u 46. minuti.
ALTER TABLE matches
  ADD COLUMN halftime_at    timestamptz,
  ADD COLUMN second_half_at timestamptz,
  ADD CONSTRAINT matches_second_half_after_halftime
    CHECK (second_half_at IS NULL OR (halftime_at IS NOT NULL AND second_half_at >= halftime_at));

ALTER TABLE match_events
  ADD COLUMN added_minute int CHECK (added_minute BETWEEN 1 AND 30),
  ADD CONSTRAINT match_events_added_needs_minute CHECK (added_minute IS NULL OR minute IS NOT NULL);

-- Najavljeni početak u budućnosti: utakmica sama prelazi u "uživo" kad dođe vrijeme.
CREATE INDEX matches_due_kickoff_idx ON matches(kickoff_at) WHERE status = 'scheduled' AND kickoff_at IS NOT NULL;
