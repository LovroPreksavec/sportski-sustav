-- Zadana uloga novih računa (nastavak 006_uloga_korisnik.sql).
-- Postojeći korisnici zadržavaju svoje uloge – mijenja se samo ono što dobiva novi račun.
ALTER TABLE users ALTER COLUMN role SET DEFAULT 'viewer';
