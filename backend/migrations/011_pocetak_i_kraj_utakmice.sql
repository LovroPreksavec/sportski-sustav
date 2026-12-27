-- Početak i kraj utakmice.
--
-- Kraj utakmice se ne zna unaprijed: sudac dosuđuje nadoknadu. Zato se pri zakazivanju upisuje samo
-- početak, a teren i ekipe se zauzmu za uobičajeno trajanje utakmice tog natjecanja (match_minutes).
-- Stvarni početak i kraj bilježi organizator ili sudac gumbima "Početak utakmice" i "Završi utakmicu";
-- tada se zauzeće terena, ekipa i suca svede na stvarno trajanje (teren se ranije oslobodi, a
-- produžetak se upiše ako je teren poslije slobodan).

ALTER TABLE leagues
  ADD COLUMN match_minutes int NOT NULL DEFAULT 90 CHECK (match_minutes BETWEEN 10 AND 300);

ALTER TABLE matches
  ADD COLUMN kickoff_at  timestamptz,   -- stvarni početak (kad je utakmica krenula)
  ADD COLUMN finished_at timestamptz,   -- stvarni kraj, uključujući nadoknadu
  ADD CONSTRAINT matches_finished_after_kickoff CHECK (finished_at IS NULL OR kickoff_at IS NULL OR finished_at >= kickoff_at);

-- Već odigrane utakmice: najbolja procjena je zakazani termin.
UPDATE matches SET kickoff_at = starts_at, finished_at = ends_at
 WHERE status = 'finished' AND starts_at IS NOT NULL;
