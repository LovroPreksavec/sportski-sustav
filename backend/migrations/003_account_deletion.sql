-- Brisanje računa: korisnik traži brisanje (lozinkom), potvrđuje ga poveznicom iz maila.
-- Račun se anonimizira (osobni podaci se brišu), a povijest lige/rezervacija/prijava štete ostaje.
ALTER TABLE users
  ADD COLUMN deleted_at           timestamptz,
  ADD COLUMN delete_token_hash    text,
  ADD COLUMN delete_token_expires timestamptz;

CREATE UNIQUE INDEX users_delete_token_hash_idx ON users (delete_token_hash) WHERE delete_token_hash IS NOT NULL;
