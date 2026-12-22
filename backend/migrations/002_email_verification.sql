-- Potvrda email adrese: novi korisnici se ne mogu prijaviti dok ne kliknu poveznicu iz maila.
ALTER TABLE users
  ADD COLUMN email_verified_at   timestamptz,
  ADD COLUMN verify_token_hash   text,
  ADD COLUMN verify_token_expires timestamptz;

-- Postojeći korisnici (stvoreni prije ove značajke) smatraju se potvrđenima.
UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL;

CREATE UNIQUE INDEX users_verify_token_hash_idx ON users (verify_token_hash) WHERE verify_token_hash IS NOT NULL;
