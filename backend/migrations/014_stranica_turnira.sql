-- Stranica turnira: opis s naslovima, poveznicama i slikama, lokacija s kartom i naslovna slika.
--
-- Opis se piše u ograničenom Markdownu (naslovi, podebljano, popisi, poveznice, slike) i crta se
-- na webu i mobitelu bez HTML-a, pa ne može podmetnuti skriptu.

-- Slike se drže u bazi, kao i potvrde uplate: jedan backup pokriva sve.
-- Poslužuju se bez prijave (oznaka <img> ne nosi token), a adresa je slučajan uuid koji se ne može pogoditi.
CREATE TABLE league_images (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  league_id   uuid NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  mime_type   text NOT NULL CHECK (mime_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
  size_bytes  int NOT NULL CHECK (size_bytes > 0),
  content     bytea NOT NULL,
  uploaded_by uuid REFERENCES users(id) ON DELETE SET NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX league_images_league_idx ON league_images(league_id);

ALTER TABLE leagues
  ADD COLUMN page_md        text CHECK (page_md IS NULL OR length(page_md) <= 20000),
  -- Gdje se igra, npr. "SRC Mladost, Jarunska 5, Zagreb"; iz toga se slaže karta i poveznice na karte.
  ADD COLUMN location_name  text CHECK (location_name IS NULL OR length(location_name) <= 200),
  -- Neobavezna točna poveznica (npr. podijeljena iz Google Maps) kad adresa nije dovoljno precizna.
  ADD COLUMN location_url   text CHECK (location_url IS NULL OR (length(location_url) <= 500 AND location_url LIKE 'https://%')),
  ADD COLUMN cover_image_id uuid REFERENCES league_images(id) ON DELETE SET NULL;
