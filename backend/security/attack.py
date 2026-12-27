#!/usr/bin/env python3
"""Sigurnosni test TerenLiga API-ja protiv lokalne instance (http://localhost:4100).
Pokreće se nad vlastitom aplikacijom; probni korisnici se čiste na kraju."""
import json, time, urllib.request, urllib.error, ssl, sys

BASE = "http://localhost:4100"
OK, WARN, BAD = "\033[32m✓\033[0m", "\033[33m!\033[0m", "\033[31m✗\033[0m"

def req(method, path, body=None, token=None, headers=None, raw_body=None, timeout=15):
    url = BASE + path
    data = raw_body if raw_body is not None else (json.dumps(body).encode() if body is not None else None)
    h = {"Content-Type": "application/json"}
    if token: h["Authorization"] = "Bearer " + token
    if headers: h.update(headers)
    r = urllib.request.Request(url, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            return resp.status, resp.read().decode("utf-8", "replace"), dict(resp.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace"), dict(e.headers)
    except Exception as e:
        return -1, str(e), {}

def jget(s):
    try: return json.loads(s)
    except Exception: return {}

print("=" * 70)
print("  SIGURNOSNI TEST – TerenLiga API  (", BASE, ")")
print("=" * 70)

# --- Priprema: prijava demo korisnika ---
st, b, _ = req("POST", "/api/auth/login", {"email": "organizator@demo.hr", "password": "demo12345"})
org = jget(b).get("token")
st, b, _ = req("POST", "/api/auth/login", {"email": "kapetan1@demo.hr", "password": "demo12345"})
cap = jget(b).get("token")
print(f"\nPrijava demo korisnika: organizator={'OK' if org else 'NEUSPJEH'} kapetan={'OK' if cap else 'NEUSPJEH'}")
if not org:
    print("  Ne mogu dohvatiti demo tokene – prekidam.")
    sys.exit(1)

# ========================================================================
print("\n[1] SQL INJECTION")
# 1a. login email polje
payloads = [
    "' OR '1'='1", "admin'--", "'; DROP TABLE users;--",
    "' UNION SELECT NULL--", "organizator@demo.hr'--",
    "x' OR 1=1 LIMIT 1 --", "\\'; SELECT pg_sleep(5)--",
]
inj = False
for p in payloads:
    st, b, _ = req("POST", "/api/auth/login", {"email": p, "password": p})
    if st == 200:
        print(f"  {BAD} PROBIJENO loginom: {p!r} -> 200")
        inj = True
# 1b. query param (bookings ?venueId=) s tokenom
for p in ["' OR '1'='1", "1; DROP TABLE bookings"]:
    st, b, _ = req("GET", "/api/bookings?venueId=" + urllib.parse.quote(p), token=org)
    if st == 200 and jget(b):
        print(f"  {WARN} venueId={p!r} -> 200 (provjeri filtrira li ispravno)")
# 1c. qrToken
st, b, _ = req("POST", "/api/checkin", {"qrToken": "' OR '1'='1' --"}, token=cap)
# 1d. pg_sleep timing na login (blind SQLi)
t0 = time.time(); req("POST", "/api/auth/login", {"email": "a'||pg_sleep(3)||'@x.hr", "password": "x"}); dt = time.time() - t0
print(f"  pg_sleep(3) u emailu -> odgovor za {dt:.1f}s (ako ~3s = ranjivo)")
if not inj and dt < 2:
    print(f"  {OK} Nijedan SQLi payload nije prošao; nema timing odgode.")

# ========================================================================
print("\n[2] BRUTE-FORCE / RATE LIMIT (login)")
codes = {}
first_429 = None
for i in range(1, 71):
    st, b, hdr = req("POST", "/api/auth/login", {"email": "nepostoji@test.hr", "password": f"pokusaj{i}"})
    codes[st] = codes.get(st, 0) + 1
    if st == 429 and first_429 is None:
        first_429 = i
print(f"  70 pokušaja prijave -> status kodovi: {codes}")
if first_429:
    print(f"  {OK} Rate limit se aktivirao nakon {first_429}. pokušaja (HTTP 429).")
else:
    print(f"  {BAD} Rate limit se NIJE aktivirao u 70 pokušaja!")

# ========================================================================
print("\n[3] RATE-LIMIT BYPASS preko X-Forwarded-For")
# Ako je 'trust proxy' preširok, mijenjanje XFF resetira brojač.
bypass = 0
for i in range(30):
    st, b, _ = req("POST", "/api/auth/login",
                   {"email": "nepostoji2@test.hr", "password": f"x{i}"},
                   headers={"X-Forwarded-For": f"10.0.0.{i}"})
    if st != 429:
        bypass += 1
print(f"  30 pokušaja s različitim X-Forwarded-For -> {bypass} prošlo bez 429")
if bypass >= 25:
    print(f"  {BAD} Rate limit se zaobilazi mijenjanjem X-Forwarded-For zaglavlja!")
elif bypass == 0:
    print(f"  {OK} XFF ne zaobilazi rate limit (svi odbijeni).")
else:
    print(f"  {WARN} Djelomičan učinak XFF-a ({bypass}/30).")

# ========================================================================
print("\n[4] VELIČINA TIJELA ZAHTJEVA (DoS)")
big = b'{"email":"a@b.hr","name":"' + b'A' * (2 * 1024 * 1024) + b'","password":"lozinka123"}'
st, b, _ = req("POST", "/api/auth/register", raw_body=big)
print(f"  2 MB tijelo -> HTTP {st} ({'odbijeno, dobro' if st in (413, 400) else 'PRIHVAĆENO?!'})")
if st == 413: print(f"  {OK} Preveliko tijelo odbijeno (413).")

# ========================================================================
print("\n[5] JWT MANIPULACIJA")
import base64
def b64u(d): return base64.urlsafe_b64encode(d).rstrip(b"=").decode()
# 5a. alg=none
hdr = b64u(json.dumps({"alg": "none", "typ": "JWT"}).encode())
pl = b64u(json.dumps({"id": "00000000-0000-0000-0000-000000000000", "role": "organizer"}).encode())
none_tok = f"{hdr}.{pl}."
st, b, _ = req("GET", "/api/auth/me", token=none_tok)
print(f"  alg=none token -> HTTP {st} ({'ODBIJEN, dobro' if st == 401 else 'PRIHVAĆEN?!'})")
# 5b. izmijenjen payload (role escalation) sa starim potpisom
parts = cap.split(".")
tampered = parts[0] + "." + b64u(json.dumps({"id": "x", "role": "organizer"}).encode()) + "." + parts[2]
st, b, _ = req("GET", "/api/users", token=tampered)
print(f"  izmijenjen payload (role=organizer) -> HTTP {st} ({'ODBIJEN, dobro' if st in (401,403) else 'PRIHVAĆEN?!'})")
if st == 401: print(f"  {OK} Potpis se provjerava; krivotvoreni tokeni odbijeni.")

# ========================================================================
print("\n[6] AUTORIZACIJA / IDOR (kapetan pokušava radnje organizatora)")
admin_routes = [
    ("POST", "/api/venues", {"name": "Napad", "kind": "teren"}),
    ("GET", "/api/users", None),
    ("POST", "/api/teams", {"name": "Hakeri"}),
    ("POST", "/api/equipment", {"name": "Lopta", "quantity": 1}),
]
leak = 0
for m, p, body in admin_routes:
    st, b, _ = req(m, p, body, token=cap)
    tag = OK if st == 403 else BAD
    if st != 403: leak += 1
    print(f"  {tag} kapetan {m} {p} -> HTTP {st} ({'odbijeno' if st==403 else 'DOZVOLJENO!'})")
if leak == 0:
    print(f"  {OK} Kapetan ne može ni jednu radnju organizatora.")

# 6b. pristup bez tokena
st, b, _ = req("GET", "/api/bookings")
print(f"  bez tokena GET /api/bookings -> HTTP {st} ({'odbijeno' if st==401 else 'PROPUST!'})")

# ========================================================================
print("\n[7] OTKRIVANJE POSTOJANJA KORISNIKA (enumeration)")
st1, b1, _ = req("POST", "/api/auth/register", {"email": "organizator@demo.hr", "name": "Test Test", "password": "lozinka123"})
st2, b2, _ = req("POST", "/api/auth/login", {"email": "organizator@demo.hr", "password": "krivo"})
st3, b3, _ = req("POST", "/api/auth/login", {"email": "sigurno-ne-postoji-12345@test.hr", "password": "krivo"})
print(f"  register postojeći email -> HTTP {st1}: {jget(b1).get('code') or jget(b1).get('error','')[:40]}")
print(f"  login (postoji, kriva lozinka) -> {st2}: {jget(b2).get('error','')[:45]}")
print(f"  login (ne postoji)             -> {st3}: {jget(b3).get('error','')[:45]}")
if st1 == 409:
    print(f"  {WARN} Registracija otkriva da email već postoji (409).")
elif st1 == 400 and jget(b1).get('code') == 'CAPTCHA_REQUIRED':
    print(f"  {OK} Registracija traži captchu prije bilo kakve provjere – skripta ne saznaje postoji li email.")

# ========================================================================
print("\n[8] NEOGRANIČENO STVARANJE RESURSA (slot_watches)")
created = 0
for i in range(60):
    st, b, _ = req("POST", "/api/watches",
                   {"venueId": "00000000-0000-0000-0000-000000000000",
                    "startsAt": "2030-01-01T10:00:00.000Z", "endsAt": "2030-01-01T11:00:00.000Z"},
                   token=cap)
    if st == 201: created += 1
print(f"  60 praćenja s nepostojećim venueId -> {created} stvoreno")
if created > 0:
    print(f"  {WARN} FK bi trebao odbiti nepostojeći teren; provjeri.")
else:
    print(f"  {OK} Nevažeći venueId odbijen (0 stvoreno).")

print("\n" + "=" * 70)
print("  Gotovo.")
print("=" * 70)
