-- Redoslijed igrača unutar linije (slijeva nadesno na terenu) i na klupi.
--
-- Kapetan povlačenjem slaže i raspored unutar linije, npr. desetku stavi u sredinu veznog reda.
-- NULL = bez zadanog mjesta: takvi igrači idu iza složenih, po broju na dresu.
-- (Broj 012 jer 011 uvodi grana s početkom i krajem utakmice; migracije su neovisne.)
ALTER TABLE players ADD COLUMN line_order int CHECK (line_order IS NULL OR line_order BETWEEN 0 AND 99);
