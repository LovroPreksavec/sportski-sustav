-- Kotizacija je OPCIONALNA: školska natjecanja je u pravilu ne naplaćuju,
-- dok klupski/ulični turniri njome pokrivaju nagrade, suce ili proslavu.
ALTER TABLE leagues
  ADD COLUMN fee_enabled  boolean NOT NULL DEFAULT false,
  ADD COLUMN fee_amount   numeric(10,2) NOT NULL DEFAULT 0 CHECK (fee_amount >= 0),
  ADD COLUMN fee_currency text NOT NULL DEFAULT 'EUR',
  ADD COLUMN fee_note     text;          -- čemu kotizacija služi (nagrade, proslava, suci…)

-- Evidencija uplata po ekipi (0 = nije plaćeno, manje od iznosa = djelomično).
ALTER TABLE league_teams
  ADD COLUMN fee_paid    numeric(10,2) NOT NULL DEFAULT 0 CHECK (fee_paid >= 0),
  ADD COLUMN fee_paid_at timestamptz,
  ADD COLUMN fee_note    text;
