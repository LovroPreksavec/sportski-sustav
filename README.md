# TerenLiga – pametni sustav za školske/lokalne lige, terene i opremu

Monorepo s tri dijela:

| Mapa | Što je | Tehnologija |
|---|---|---|
| `backend/` | REST API | Node.js 22, Express 5, TypeScript, **PostgreSQL**, zod, JWT |
| `web/` | Administracija (hamburger izbornik, 5 tema + vlastita glavna i sporedna boja) | React 19 + TypeScript + Vite |
| `mobile/` | Check-in QR, rezultati uživo/offline, prijava štete, push | React Native (Expo SDK 58) + TypeScript |

## Zašto PostgreSQL
Sustav stoji i pada na tome da se termin ne smije rezervirati dvaput. Postgres to rješava **u samoj bazi**:
`EXCLUDE USING gist (venue_id WITH =, during WITH &&)` na tablici `bookings` odbija svaki preklapajući termin
čak i kad dva zahtjeva stignu istodobno (testirano: 20 paralelnih zahtjeva → točno 1 uspije, 19 dobije HTTP 409).
Isti mehanizam štiti ekipe (`team_slots`) i suce (`matches_referee_no_overlap`) od dvostruke utakmice.

## Pokretanje
Potrebno: Node 22+, PostgreSQL 14+ (ili `docker compose up -d`).

```bash
# 1) Backend
cd backend
cp .env.example .env          # postavi DATABASE_URL i JWT_SECRET
npm install
npm run migrate               # kreira tablice (pokreće se i automatski pri startu)
npm run seed                  # (neobavezno) demo podaci, lozinka demo12345
npm run seed:teams            # (neobavezno) testne ekipe sa sastavom – radi i na punoj bazi
npm run dev                   # http://localhost:4100
npm test                      # integracijski testovi (trebaju praznu testnu bazu u DATABASE_URL!)

# 2) Web
cd web && npm install && npm run dev      # http://localhost:5173 (proxy /api -> :4100)

# 3) Mobitel
cd mobile && npm install
cp .env.example .env          # EXPO_PUBLIC_API_URL = http://<IP-računala>:4100
npx expo start                # skeniraj QR u Expo Go (ili npm run android / ios)
```
> ⚠ `npm test` **briše sve** u shemi `public` baze iz `DATABASE_URL` – koristi zasebnu testnu bazu.

Prvi registrirani korisnik postaje **organizator**; svi ostali su **obični korisnici** (prate lige, tablice,
raspored i rezultate) dok im organizator ne dodijeli ulogu kapetana ili suca (web → Korisnici i uloge).
Mobitel se prijavljuje istim računom.

## Stalni rad na serveru (testno okruženje)
Backend s `WEB_DIST=../web/dist` poslužuje i izgrađeni web na istom portu (4100), pa je dovoljan jedan proces.
Na testnom serveru sve vrti `systemd --user` (s uključenim *linger*, pa radi i kad nitko nije prijavljen i nakon restarta):

| Servis | Što radi |
|---|---|
| `terenliga-db` | privatni PostgreSQL klaster (`~/.local/share/terenliga`, samo unix socket, port 5433) |
| `terenliga-api` | `node dist/index.js`, env u `~/.config/terenliga/api.env` |
| `terenliga-tunnel` | Cloudflare quick tunnel → privremena `https://….trycloudflare.com` domena |
| `terenliga-expo` | Expo/Metro dev server za mobitel (port 8190); pri startu sam čita adrese tunela i postavlja `EXPO_PUBLIC_API_URL` |
| `terenliga-expo-tunnel` | Cloudflare quick tunnel za Metro → u Expo Go upiši `exps://….trycloudflare.com` |

```bash
systemctl --user status terenliga-api                      # stanje
journalctl --user -u terenliga-tunnel | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' | tail -1   # trenutna domena
journalctl --user -u terenliga-expo -o cat | grep 'Expo Go:' | tail -1   # adresa za Expo Go
# nova verzija: (cd web && npm run build) && (cd backend && npm run build) && systemctl --user restart terenliga-api
```
> Domena se mijenja svaki put kad se tunel ponovno pokrene (to je privremeno rješenje za testiranje).

## Registracija i potvrda emaila
Registracija je moguća na webu i na mobitelu (ime, email, lozinka + ponovljena lozinka). Nakon registracije
poslužitelj šalje mail s jednokratnom poveznicom `…/potvrda-emaila?token=…` (vrijedi 24 h; u bazi se čuva samo hash tokena).
Dok email nije potvrđen, prijava vraća `403 EMAIL_NOT_VERIFIED`, a aplikacija nudi ponovno slanje poveznice.
Otvaranje poveznice potvrđuje adresu i odmah prijavljuje korisnika na webu.

| Varijabla | Opis |
|---|---|
| `SMTP_URL` | npr. `smtps://korisnik:lozinka@smtp.gmail.com:465`. **Prazno = mail se ne šalje, poveznica se ispiše u log poslužitelja.** |
| `MAIL_FROM` | pošiljatelj, npr. `TerenLiga <no-reply@domena.hr>` |
| `APP_URL` / `APP_URL_FILE` | javna adresa weba za poveznicu u mailu (ili datoteka s adresom – za promjenjivu domenu tunela). Namjerno se **ne** uzima iz `Host` zaglavlja zahtjeva. |

Korisnici stvoreni prije ove značajke (i demo korisnici iz `seed`) smatraju se potvrđenima.

### Zaštita od lažnih računa
Masovno otvaranje računa koče četiri prepreke, redom kojim ih zahtjev prolazi:

1. **Captcha u obrascu registracije** (web i mobitel): korisnik prepiše 5 znakova sa slike. Captcha je vlastita
   (`backend/src/lib/captcha.ts`), bez vanjskog servisa – reCAPTCHA/Turnstile traže stalnu domenu, a testni tunel
   je mijenja pri svakom pokretanju. Slika je SVG **bez ijednog `<text>` elementa**: svaki znak je nacrtan potezima,
   točke su nasumično pomaknute, znakovi zakrenuti, kroz sliku idu linije iste debljine kao slova, a elementi su
   ispremiješani, pa ni redoslijed u dokumentu ne odaje rješenje. Odgovor ostaje na poslužitelju, vrijedi 10 minuta i
   provjerava se **jednom** – kriv pokušaj troši captchu, pa je nema smisla pogađati. Captcha se provjerava prva, pa
   skripta bez nje ne saznaje ni postoji li email.
2. **Najviše 10 novih računa po IP adresi na sat** (`REGISTER_LIMIT_PER_HOUR`). Broje se samo uspješne registracije,
   pa krivo prepisana captcha ne troši kvotu; pogađanje ograničava limit od 60 captcha po IP-u u 15 minuta.
3. **Bez adresa za jednokratnu upotrebu** (mailinator, yopmail, 10minutemail… – popis u `lib/disposable-email.ts`).
4. **Potvrda emaila** – račun ništa ne može dok se adresa ne potvrdi.

| Varijabla | Zadano | Opis |
|---|---|---|
| `CAPTCHA` | – | `off` isključuje captchu (samo za skripte nad lokalnom instancom, nikad javno) |
| `REGISTER_LIMIT_PER_HOUR` | 10 | novih računa po IP-u u sat vremena |
| `APPLICATION_LIMIT_PER_HOUR` | 10 | prijava ekipa po korisniku u sat vremena (sva natjecanja zajedno) |

> Captche koje čekaju odgovor čuvaju se u memoriji procesa (najviše 10 000), pa restart poslužitelja poništi
> otvorene obrasce – korisnik samo zatraži novu sliku. Ako se API ikad pokrene u više procesa, spremište treba
> premjestiti u bazu.

## Brisanje računa
Web → Postavke (ili Profil na mobitelu) → *Obriši račun*: upiše se lozinka, stiže mail s poveznicom `…/brisanje-racuna?token=…`
(vrijedi 1 h), a brisanje se potvrđuje klikom na toj stranici. Zatim stiže mail „Račun je obrisan".
Račun se **anonimizira** (ime, email, lozinka, push token se brišu), buduće osobne rezervacije se otkazuju, a
odigrane utakmice i prijave štete ostaju bez imena. Postojeće sesije odmah prestaju vrijediti. Jedini organizator
ne može obrisati račun dok ulogu ne dodijeli nekom drugom.

> Mailovi se šalju u pozadini – spor ili nedostupan SMTP ne usporava registraciju; neuspjeli mail završi u logu s poveznicom.

## Sigurnost
Provjereno (pregled koda + skripta `backend/security/attack.py` koja aktivno napada lokalnu instancu):

| Vektor | Stanje |
|---|---|
| **SQL injection** | Otporno – svi upiti parametrizirani (`$1,$2…`), ulaz validiran `zod`-om; ni jedan payload ni timing (`pg_sleep`) nije prošao. |
| **Brute-force (prijava)** | Rate limit 50/15 min po IP-u (`429`); ponovno slanje potvrde 5/15 min. Kroz tunel se ne da zaobići preko `X-Forwarded-For` (cloudflared postavlja pravu IP). |
| **Krivotvoreni JWT** | Odbijeno – potpis se provjerava, `alg=none` i izmijenjeni payload ne prolaze (fiksiran `HS256`). |
| **Ovlasti / IDOR** | Kapetan/sudac ne mogu radnje organizatora; tuđu rezervaciju ne mogu otkazati; obrisan račun i promjena uloge vrijede odmah (provjera u bazi). |
| **DoS – tijelo zahtjeva** | Ograničeno na 200 kB (`413`). |
| **Masovni lažni računi** | Captcha na registraciji, 10 računa/h po IP-u, bez jednokratnih adresa, obavezna potvrda emaila. |
| **Spam prijava na turnir** | Jedna aktivna prijava po korisniku po natjecanju (najviše 3 pokušaja), 10 prijava/h po korisniku. |

Popravljeno u sklopu pregleda:
- **API se veže na `127.0.0.1`** u produkciji (`HOST`), pa nije izravno izložen na internetu – promet ide samo kroz Cloudflare tunel (HTTPS + zaštita od DDoS-a). Prije je port 4100 bio dostupan na javnom IP-u preko običnog HTTP-a.
- Preveliko tijelo vraća `413` (prije `500`); JWT fiksiran na `HS256`.

Preostale preporuke (nisu kritične): rate limit je po IP-u – više korisnika iza istog NAT-a (škola) dijeli kvotu, pa za javni pristup razmisli o rate limitu na razini Cloudflarea; registracija razlikuje postojeći od nepostojećeg emaila (otkrivanje postojanja računa) što je svjestan kompromis radi korisničkog iskustva – ali tek nakon riješene captche, pa se ne da skriptom provjeriti popis adresa.

> `attack.py` je za testiranje nad **vlastitom** instancom: `python3 backend/security/attack.py` (traži pokrenut API na `localhost:4100` s demo podacima).

## Turnir koji vodi korisnik, formati i preglednost
**Turnir može napraviti svaki prijavljeni korisnik** (web → *Natjecanja* → **Novi turnir**, mobitel → *Lige* →
**Napravi svoj turnir**). Tko ga napravi, **vodi ga kao organizator – ali samo njega**: dodaje ekipe, izvlači
ždrijeb, raspoređuje termine, rješava prijave i unosi rezultate i tijek utakmica. Globalna uloga mu se pritom
ne mijenja; na tuđim natjecanjima i dalje samo gleda. Globalne ekipe i tereni ostaju u domeni organizatora sustava.

### Načini igranja
| Format | Kako teče | Pobjednik |
|---|---|---|
| **Liga** | svatko protiv svakoga (jedno- ili dvokružno) | prvi na tablici |
| **Eliminacija** | tko izgubi, ispada; neobavezna utakmica za 3. mjesto (gubitnici polufinala) | pobjednik finala |
| **Liga + eliminacija** | ligaška faza u kojoj svaka ekipa odigra zadani broj utakmica, pa najbolji s tablice prelaze u eliminaciju (po uzoru na noviji format Lige prvaka) | pobjednik finala |

- **Ždrijeb** se slaže klasično: broj mjesta je prva potencija dvojke koja prima sve prijavljene, a višak su
  **slobodni prolazi** koje dobivaju najbolji nositelji – tako se nositelji 1 i 2 mogu sresti tek u finalu.
  Slobodan prolaz ne stvara utakmicu, ekipa jednostavno čeka u idućem kolu.
- Utakmica eliminacije **smije biti bez ekipa**: dok se par ne zna, umjesto imena stoji „pobjednik ranije
  utakmice" ili „2. s tablice". Čim utakmica završi, pobjednik se sam upisuje u sljedeće kolo.
- **Neriješeno u eliminaciji ne prolazi.** Dok nisu upisani jedanaesterci, pobjednika nema – kartica *Ždrijeb*
  i popis *Konflikti* to javljaju, a voditelj ih upisuje u par dodira.
- U kombiniranom formatu se **eliminacija popuni iz tablice sama** čim ligaška faza završi (prije toga je
  dostupan gumb *Popuni sada*). Tablica broji **samo ligašku fazu** – utakmice eliminacije u nju ne ulaze.

### Preglednost
| Postavka | Tko vidi turnir |
|---|---|
| **Javno** *(zadano)* | svatko; turnir je na popisu natjecanja |
| **Privatno** | samo voditelj i sudionici (kapetani prijavljenih ekipa, prijavitelji, dodijeljeni suci) |
| **Preko poveznice** | tko ima poveznicu s tokenom; turnir **nije** na popisu |

Nedostupan turnir vraća **404, a ne 403** – privatni turnir ne odaje ni to da postoji, pa se iz popisa ne može
iščitati tko što organizira. Na privatni turnir se ne može ni prijaviti ekipa; poveznica vrijedi kao pozivnica.
Voditelj u kartici *Ekipe* kopira poveznicu ili **izda novu** (čime stara prestaje vrijediti). Token vidi samo
voditelj – dijeljeni odgovor ga ne sadrži.

### Stranica turnira
Voditelj turnira na webu otvara *Stranica turnira → Uredi stranicu* i dobiva uređivač s **pretpregledom uživo**
(na širokom ekranu uz tekst, na uskom kao zasebna kartica). Svi koji otvore turnir to vide u kartici **O turniru**,
na webu i mobitelu:

- **Opis** u ograničenom Markdownu: `# naslov`, `**podebljano**`, `*nakošeno*`, `[tekst](https://…)`, `- popis`,
  `1. popis`, `> napomena`, `---` i slike u vlastitom retku (više slika zaredom = galerija). Alatna traka umeće
  oznake, pa ih ne treba pamtiti.
- **Lokacija**: adresa ili naziv mjesta, uz neobaveznu točnu poveznicu (npr. podijeljenu iz Google Maps).
  Stranica nudi gumbe *Google Maps* i *Apple Karte*, a web i ugrađenu kartu koja se učitava tek na klik.
- **Naslovna slika** iznad imena turnira i **slike u opisu**: PNG, JPEG, WebP ili GIF, do 3 MB, najviše 40 po turniru.

Opis se crta iz vlastitog parsera (`web/src/markdown.ts`, ista datoteka u `mobile/src/`), a ne kao HTML, pa ni
zlonamjeran tekst ne može podmetnuti skriptu. Poveznice smiju voditi samo na `https://`, `http://`, `mailto:` i
`tel:`, a slike samo s vlastitog poslužitelja (tuđa slika postaje poveznica, jer bi mogla pratiti posjetitelje).
Vrsta slike provjerava se iz sadržaja datoteke, ne iz zaglavlja. Slike su na `/api/images/<uuid>` bez prijave,
jer oznaka `<img>` ne šalje token. Adresa je slučajan uuid koji se ne može pogoditi. Za privatni turnir to znači
da sliku vidi svatko tko dobije njezinu adresu.

## Kotizacija (opcionalno)
Pri stvaranju lige/turnira organizator može uključiti **kotizaciju** (iznos po ekipi, valuta i čemu služi).
Po defaultu je **isključena** – školska i besplatna natjecanja je ne vide nigdje u sučelju. Klupski i ulični
turniri njome pokrivaju nagrade, suce ili proslavu.

Kartica *Kotizacija* u ligi pokazuje zbroj (očekivano / prikupljeno / preostaje) i uplate po ekipi
(plaćeno, djelomično, nije plaćeno) uz bilješku (npr. „gotovina", „prva rata"). Isključivanje kotizacije
ne briše već evidentirane uplate, a promjena popisa ekipa čuva uplate onih koje ostaju.

## Prijava ekipe na turnir, sastav i formacija
Ekipe se prijavljuju **same**, bez da ih organizator unosi ručno:

1. Korisnik otvori natjecanje (web → *Lige*, mobitel → *Lige*) i klikne **Prijavi ekipu**: upiše naziv ekipe
   (ili odabere svoju postojeću), kontakt, poruku i sastav s pozicijama. Ako se naplaćuje kotizacija,
   priloži **potvrdu uplate** (PDF ili slika, do 5 MB).
2. Ekipa odmah nastaje i **prijavitelj postaje njezin kapetan** (obični korisnik time dobiva ulogu *Kapetan*),
   pa može slagati sastav i formaciju bez čekanja.
3. Organizator u kartici **Prijave** vidi prijavu, preuzme potvrdu uplate i prijavu **prihvati** (ekipa ulazi
   u natjecanje, uz mogućnost da se kotizacija odmah evidentira kao uplaćena) ili **odbije** uz obrazloženje.
   Prijavitelj o odluci dobiva email.

Prijave se zatvaraju čim je generiran raspored (ili je natjecanje završeno), jer parovi tada više ne bi bili točni.
Prijavu se dok čeka odluku može povući, a prilog zamijeniti.

**Jedna prijava po korisniku.** Na isto natjecanje korisnik ima najviše jednu aktivnu prijavu (na čekanju ili
prihvaćenu) – inače bi svaka nova prijava stvorila novu ekipu i zatrpala voditelja. Nakon povlačenja ili odbijanja
smije pokušati ponovno, ali **najviše 3 puta ukupno** po natjecanju (krug „prijavi → povuci" se ne može vrtjeti
unedogled); za više se javlja organizatoru. Provjera se radi uz zaključan redak korisnika, pa ni istodobni zahtjevi
ne prolaze dvaput (testirano: 5 paralelnih → točno 1 uspije), i to prije stvaranja ekipe – odbijena prijava ne
ostavlja ekipu za sobom. Uz to vrijedi limit od 10 prijava na sat po korisniku na sva natjecanja zajedno.
Sučelje umjesto gumba *Prijavi ekipu* prikazuje stanje vlastite prijave.

**Format ekipe** je postavka natjecanja: koliko je igrača u polju i igra li se s vratarom – `10+1` (nogomet),
`5+1` (mali nogomet), `5+0` (bez vratara). Zapisuje se pri stvaranju lige, a mijenja u kartici *Ekipe*.

**Formacija** se ne upisuje nego **proizlazi iz pozicija igrača** prve postave: broj igrača u obrani, veznom
redu i napadu daje zapis poput `4-3-3` za format 10+1 ili `2-1-2` za format 5+1. Igrači na klupi se ne broje.
Stranica ekipe crta postavu na terenu **s klupom ispod** i javlja što ne valja („u prvoj postavi nedostaje 2 igrača",
„nije određen vratar"). Linije se prikazuju i broje odozgo prema dolje kao na terenu: **napad, vezni red, obrana,
vratar** (zapis formacije i dalje ide od obrane, jer se formacije tako pišu: `4-3-3` = 4 obrane, 3 vezna, 3 napadača).

Kapetan **povlači igrače** (mišem ili prstom, na webu i na mobitelu) na drugu liniju ili na klupu – formacija se
preračuna odmah. Povlačenjem se mijenja i **raspored unutar linije** (slijeva nadesno), npr. desetka u sredinu
veznog reda; oznaka pokazuje gdje će igrač pasti, a raspored se pamti (`players.line_order`). Isto se može i bez
povlačenja: dodir (ili Enter) na igrača ga odabere, a dodir na liniju ili klupu ga premjesti na njezin kraj; na webu
ga strelice ←/→ pomiču unutar linije. Tablica sastava služi samo za podatke: ime, broj na dresu i uklanjanje igrača. Na webu se može upisati
i cijela formacija (npr. `4-3-3`), pa sustav sam rasporedi igrače po linijama.

> Prilozi se čuvaju u bazi (`application_documents.content`), pa jedan backup baze pokriva i dokumente,
> a nema zasebnog spremišta za podesiti. Dopušteni su PDF, JPEG, PNG, WEBP i HEIC.

## Tijek utakmice i statistika igrača
Rezultat govori *koliko*, a tijek utakmice *tko*. Golove bilježi **samo organizator** (web → liga → *Utakmice* → **Tijek**,
mobitel → utakmica → *Tijek*): odabere ekipu, strijelca iz sastava, po želji asistenta i minutu. Zapis je namjerno kratak –
unosi se uz teren, u nekoliko dodira.

- **Rezultat se preračuna sam** iz zabilježenih golova, pa tablica lige ostaje usklađena s onim što je upisano.
  Prvi gol prebacuje utakmicu u stanje *uživo*.
- **Završenu utakmicu sustav ne dira** – sudac je rezultat već potvrdio. Ako se upisani rezultat ne poklapa s tijekom,
  organizator vidi upozorenje i gumb **Uskladi rezultat**.
- **Autogol** se u rezultatu pripisuje protivniku, a strijelcu se vodi odvojeno (nikad kao postignuti pogodak).
- **Asistencije** se bilježe samo ako natjecanje to traži (`Bilježi asistencije`); gdje se ne prate, izbornik ih ni ne nudi.
- Strijelac i asistent moraju biti u sastavu svoje ekipe, a ime se **prepisuje u zapis**, pa povijest ostaje čitljiva
  i kad kapetan kasnije makne igrača iz sastava.

### Početak i kraj utakmice (nadoknada)
Kraj utakmice se ne zna unaprijed – sudac dosuđuje nadoknadu. Zato se pri zakazivanju (*Termin*) upisuje
**samo početak**, a teren, ekipe i sudac se zauzmu za uobičajeno **trajanje utakmice** natjecanja (zadano 90 min,
mijenja se u kartici *Ekipe* → Format ekipe).

Na samoj utakmici (web → *Utakmice* → **Vodi utakmicu**, mobitel → utakmica):
1. **Početak utakmice** – „počinje sada" ili upisano vrijeme ako se gumb nije stisnuo na vrijeme. Utakmica ide *uživo* (0 : 0).
   Vrijeme se smije upisati i **unaprijed** (do kraja zakazanog termina) – to je najavljeni početak: svi ga vide na
   popisu utakmica („počinje u 18:15"), a utakmica u to vrijeme sama ide uživo.
2. **Kraj 1. poluvremena** i **početak 2. poluvremena** – sada ili upisano vrijeme. Po njima se računa minuta utakmice:
   nakon isteka poluvremena (pola trajanja utakmice) broji se **sudačka nadoknada** (45+2'), a drugo poluvrijeme kreće
   od 46'. Minuta se vidi uz oznaku *uživo* i sama se predloži pri unosu gola; gol u nadoknadi upisuje se kao `45+2`
   (sprema se kao minuta 45 i nadoknada 2, pa se slaže prije gola u 46. minuti).
3. **Završi utakmicu** – konačni rezultat ulazi u tablicu, a **kraj je trenutak kad je gumb stisnut**, pa se nadoknada
   sama uračuna. Rezultat je onaj iz zabilježenih golova (ili upisan ručno).

Zauzeće termina se tada svede na stvarno trajanje: raniji kraj **oslobađa teren** (javlja se onima koji ga prate),
a nadoknada ga **produži** ako je teren poslije slobodan; ako nije, ostaje zakazani termin, a stvarni kraj se ipak
zabilježi. Rezultat upisan više od sat vremena nakon zakazanog kraja smatra se naknadnim unosom i ne razvlači termin.
Početak, poluvrijeme i kraj smiju upisati voditelj natjecanja i **dodijeljeni sudac**.

**Unos rezultata na mobitelu** (brojač golova, radi i bez mreže) otvara se s utakmice ili iz kartice *Utakmice* –
nudi se voditelju natjecanja (i vlasniku turnira, ne samo globalnom organizatoru) i sucu te utakmice. Konačni
rezultat poslan s mobitela bilježi kraj utakmice u trenutku unosa na uređaju, i kad se sinkronizira kasnije.

**Pregled učinka** stoji na tri mjesta:

| Gdje | Što pokazuje |
|---|---|
| Uz redak utakmice (⚽ ikona) | imena strijelaca s minutama, odmah u rasporedu |
| Kartica *Statistika* na utakmici | tablica: igrač, ekipa, golovi, asistencije, autogolovi |
| Kartica *Strijelci* u ligi | poredak strijelaca i asistenata cijelog natjecanja |

### Sezone: isti turnir kroz godine
Turniri se ponavljaju svake godine, pa je **svako izdanje zasebno natjecanje** sa svojom **sezonom** (godina,
uz neobaveznu oznaku poput `2026/27`). Izdanja istog turnira vežu se na isti **ciklus** (npr. „Školska liga"),
po čemu se prošlogodišnji turnir razlikuje od ovogodišnjeg, a da se rezultati ne miješaju:

- ciklus i sezona se biraju pri stvaranju lige, a postojećoj se mogu dodati naknadno (kartica *Ekipe* → *Sezona i ciklus turnira*);
- isti turnir ima najviše jedno izdanje po sezoni (jedinstven par ciklus + sezona);
- zaglavlje lige nudi prijelaz na ostala izdanja, pa je prošlogodišnja tablica udaljena jedan klik.

**Statistika igrača** (klik na ime igrača bilo gdje – sastav, tablica učinka, strijelci) zbraja njegove golove i
asistencije **po izdanjima**, grupirano po ciklusu, novija sezona prva:

```
Josip Vukić · Vezni red · Vukovi
6 golova · 2 asistencije · 6 utakmica s učinkom · 2 izdanja

Školska liga
  2026/27   Školska liga 2026/27   2 gola, 1 asistencija, 2 utakmice
  2025/26   Školska liga 2025/26   4 gola, 1 asistencija, 4 utakmice
```

> „Utakmica s učinkom" je utakmica u kojoj je igrač zabio ili asistirao – sustav ne vodi evidenciju nastupa,
> pa se ne pretvara da zna tko je sve bio na terenu.

`npm run seed` postavi oba izdanja „Školske lige" (2025/26 odigrana, 2026/27 u tijeku) s golovima i asistencijama,
pa se statistika kroz godine vidi odmah bez ručnog unosa.

Uz to, `npm run seed:teams` dodaje **testne ekipe s upisanim sastavom** (13 igrača, 4-3-3 + dvojica na klupi).
Ta skripta ne traži praznu bazu i ništa ne briše – ekipu koja već postoji preskače, pa se smije pokrenuti više
puta i nad bazom koja je u upotrebi. Ekipe nisu ni u jednom natjecanju; organizator ih sam dodaje u turnir.

## Obavijesti izvan aplikacije
Push obavijest vidi samo tko ima instaliranu mobilnu aplikaciju, pa sustav šalje i **email**:

| Kada | Tko dobiva |
|---|---|
| **Podsjetnik** na utakmicu (zadano 24 h prije) | kapetani obiju ekipa i dodijeljeni sudac |
| **Termin je određen** / **promjena termina ili dvorane** | kapetani obiju ekipa i sudac |
| **Praćeni termin se oslobodio** | svi koji su ga pratili |
| **Nova prijava ekipe** | svi organizatori |
| **Prijava prihvaćena / nije prihvaćena** | prijavitelj ekipe |

Podsjetnik se za isti termin šalje samo jednom (tablica `sent_notifications`); pomakne li se termin,
stiže novi. Svaki korisnik može isključiti email obavijesti (web → Postavke → Obavijesti, mobitel → Profil).
Šalje se samo na **potvrđene** adrese.

| Varijabla | Zadano | Opis |
|---|---|---|
| `REMINDER_HOURS` | 24 | koliko sati prije utakmice ide podsjetnik |
| `REMINDER_INTERVAL_MIN` | 15 | koliko često radnik provjerava |
| `REMINDERS` | – | `off` isključuje podsjetnike |

### Zvonce u aplikaciji
Sve što ide pushom sprema se i u aplikaciji (tablica `notifications`), pa se može pročitati i na webu i kad push
nije stigao. Zvonce je u gornjoj traci weba i u zaglavlju mobilne aplikacije, sa značkom nepročitanih. Dodir na
obavijest vodi na turnir, utakmicu ili opremu, a označava je pročitanom. Isto radi i dodir na push obavijest.
Na webu se nova obavijest pojavi i kao skočna poruka u gornjem desnom kutu (provjera svakih 15 s dok je kartica
preglednika vidljiva; poruka nestaje nakon 8 s ili prema Postavkama, a obavijest ostaje nepročitana u zvoncu).
Obavijesti starije od 90 dana brišu se same.

## Postavke (web)
Kartice *Izgled*, *Rad aplikacije*, *Obavijesti* i *Račun*. Tema, vlastite boje i sve iz `web/src/prefs.ts`
(tekst, razmaci, početna stranica, sati kalendara, početne vrijednosti za *Igraj*, skočne poruke…) pamte se
na uređaju u `localStorage`; email obavijesti vrijede za cijeli račun. Nova postavka dodaje se u `DEFAULTS`
(i `CHOICES` ako se bira s popisa), a neispravna spremljena vrijednost zamjenjuje se zadanom.

## Utakmice izvan turnira (Igraj)
Na webu *Igraj – pozivi na utakmicu*, na mobitelu kartica **Igraj**. Bilo koji korisnik napravi utakmicu
(vrijeme, mjesto, koliko igrača treba) i zove igrače na tri načina:

| Način | Tko prima poziv |
|---|---|
| **Po imenu** | korisnik kojeg pronađeš pretragom; pronaći se mogu samo oni koji su uključili *Mogu me pronaći po imenu* |
| **U okolici** | igrači koji su se označili *Dostupan sam sada*, u krugu od 2, 5, 10 ili 25 km od mjesta utakmice, najbliži prvi |
| **Poveznicom** | bilo tko (WhatsApp, SMS…); s poveznicom se vidi i zatvorena utakmica i javlja se jednim klikom |

**Otvorena** utakmica (zadano) vidljiva je dostupnim igračima u okolici, pa se mogu i sami javiti. Kad se
popune sva mjesta, sljedeći se ne može javiti, ni kad se dvojica jave istodobno. Pozivi, odgovori, promjene
i otkazivanje stižu u zvonce i pushom.

**Privatnost lokacije.** Dostupnost traži lokaciju uređaja, a sprema se **zaokružena na 0,01° (oko 1 km)**.
Drugima se nikad ne vraća, nego samo približna udaljenost (*~3 km*). Dostupnost sama istječe nakon odabranog
vremena (najviše 12 sati), a *Više nisam dostupan* odmah briše lokaciju. Brisanje računa briše i nju.

**Zaštita od spama.** Najviše 10 novih utakmica dnevno po korisniku i 60 pozvanih po utakmici. Poziv u okolici
šalje se najviše 3 puta po utakmici, svaki put do 30 igrača, a isti igrač ne dobiva isti poziv dvaput.

## Uloge
Novi račun dobiva ulogu **Korisnik** – to je zadana uloga i ništa ne može pokvariti; ostale dodjeljuje organizator.
Uz globalne uloge postoji i **voditelj turnira**: tko napravi turnir, vodi ga – ali samo njega.

Uloga se zato **ne ispisuje uz ime u sučelju**: mijenja se u hodu (prijavom ekipe korisnik postaje kapetan,
vlastitim turnirom njegov voditelj) i ne određuje se pri registraciji, pa bi stalna oznaka govorila manje
nego što se čini. Tko je što, vidi se tamo gdje se i mijenja: **Korisnici i uloge**.

| | Organizator | Kapetan | Sudac | Korisnik *(zadano)* |
|---|---|---|---|---|
| Globalne ekipe, tereni, korisnici | ✅ | – | – | – |
| **Svoj turnir: ekipe, ždrijeb, raspored, prijave, rezultati, preglednost** | ✅ *(svi turniri)* | ✅ | ✅ | ✅ |
| Tuđi turnir: bilo kakva izmjena | ✅ | – | – | – |
| Rezervacija terena | ✅ | ✅ (za svoju ekipu) | – | – |
| Unos rezultata, početak i kraj utakmice | ✅ | – | ✅ (samo dodijeljene utakmice) | – |
| Tijek utakmice (golovi i asistencije) | ✅ | – | – | – |
| Check-in | ✅ | ✅ | ✅ | – |
| Prihvaćanje prijava ekipa, format natjecanja | ✅ *(svi)* | – | – | – |
| Sastav i formacija ekipe | ✅ | ✅ (svoja ekipa) | – | – |
| Prijava ekipe na turnir *(time postaje kapetan)* | ✅ | ✅ | ✅ | ✅ |
| Prijava štete, praćenje slobodnog termina | ✅ | ✅ | ✅ | ✅ |
| Pregled liga, tablica, ždrijeba, rasporeda, sastava i rezultata | ✅ | ✅ | ✅ | ✅ (prema preglednosti turnira) |
| Pregled tijeka utakmice i statistike igrača | ✅ | ✅ | ✅ | ✅ |

## Kako rade „mišići"
- **Dupli booking:** EXCLUDE constraint + transakcije (`backend/src/lib/scheduling.ts`, `routes/bookings.ts`); greška baze `23P01` → HTTP 409 s razumljivom porukom.
- **Parovi:** round-robin (`lib/fixtures.ts`), jedno/dvokružno, neparan broj ekipa → slobodno kolo.
- **Ždrijeb i formati:** `lib/brackets.ts` je čista logika (redoslijed nositelja, slobodni prolazi, nazivi kola,
  tko ide dalje), a `lib/tournament.ts` je upisuje u bazu i vodi ždrijeb. Utakmica pamti odakle joj stižu ekipe
  (`home_source_id` + `winner`/`loser`, ili `home_seed` za mjesto s tablice), pa se pobjednik propagira jednim
  `UPDATE`-om i samo u utakmice koje još nisu počele – ispravak starog rezultata ne mijenja odigrano.
- **Preglednost:** `lib/access.ts` je jedno mjesto na kojem se odlučuje tko što vidi i tko vodi natjecanje
  (`leagueAccess`/`matchAccess` middleware + uvjet `visibleLeagues()` za popise). Nedostupan turnir vraća 404.
- **Automatski raspored:** traži slobodne termine kroz više terena/dana, svaki pokušaj u SAVEPOINT-u.
- **Tablica:** računa se uvijek iz odigranih utakmica po pravilima lige (bodovi za W/D/L), pa promjena pravila vrijedi odmah.
- **Formacija:** `lib/formation.ts` broji igrače prve postave po linijama i uspoređuje ih s formatom natjecanja,
  pa se zapis (`4-3-3`) i popis nedostataka računaju iz istog izvora i na webu i na mobitelu.
- **Tijek utakmice:** `lib/events.ts` iz istih zapisa računa i rezultat i učinak po igraču, pa se brojke na webu i
  mobitelu ne mogu razići. Statistika kroz godine je obično zbrajanje po izdanjima (`routes/events.ts`), bez posebne
  „povijesne" tablice – prošla sezona je samo liga s manjim `season`.
- **Offline rezultati:** mobitel sprema unose u trajni red (`mobile/src/offline.ts`) i šalje ih kad se vrati mreža.
  Poslužitelj je idempotentan (`opId`) i primjenjuje *last-write-wins* po vremenu unosa na uređaju.
- **Push „termin je slobodan":** kad se rezervacija otkaže, svi koji prate preklapajući termin dobiju obavijest.
  ⚠ Od Expo SDK 53 push **ne radi u Expo Go na Androidu** – treba development build (`eas build --profile development`) i `eas init` (upiši `projectId` u `mobile/app.json`).

## Git tijek rada
`main` = stabilno (zaštićena grana, merge samo kroz Pull Request) · `develop` = integracija ·
`feature/<naziv>`, `fix/<naziv>` = rad. CI (`.github/workflows/ci.yml`) vrti tipove i testove na svakom PR-u.
