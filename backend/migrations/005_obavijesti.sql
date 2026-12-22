-- Obavijesti izvan aplikacije: push radi samo dok je mobilna aplikacija instalirana i otvorena,
-- a email stiže i kad korisnik nije u aplikaciji (podsjetnik na utakmicu, promjena termina/dvorane).
ALTER TABLE users ADD COLUMN notify_email boolean NOT NULL DEFAULT true;

-- Spriječava dvostruko slanje iste obavijesti (npr. podsjetnik za isti termin pri svakom prolazu).
CREATE TABLE sent_notifications (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       text NOT NULL,
  dedupe_key text NOT NULL,
  sent_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind, dedupe_key)
);
CREATE INDEX sent_notifications_sent_at_idx ON sent_notifications (sent_at);
