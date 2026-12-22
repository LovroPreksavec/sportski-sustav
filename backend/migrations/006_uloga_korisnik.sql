-- Nova (zadana) uloga: "viewer" = obični korisnik.
-- Registracija više ne dodjeljuje kapetanstvo: tko se prijavi, prvo je samo gledatelj
-- (pregled liga, tablica, rasporeda i rezultata), a organizator ga po potrebi
-- promakne u kapetana ili suca.
--
-- PostgreSQL ne dopušta korištenje nove enum vrijednosti u istoj transakciji u kojoj je dodana,
-- a migracije se izvode svaka u svojoj transakciji – zato je postavljanje DEFAULT-a
-- odvojeno u 007_uloga_korisnik_default.sql.
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'viewer';
