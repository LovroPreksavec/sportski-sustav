import { useState, type FormEvent } from 'react';
import { THEMES, themeColors, useTheme } from '../theme';
import { patch, post, type User } from '../api';
import { Icon } from '../components/Icon';
import { ErrorBox, PasswordInput } from '../components/ui';
import { TOAST_PREVIEW } from '../components/Bell';
import { useAuth } from '../auth';
import { navFor } from '../nav';
import { CHOICES, resetPrefs, setPrefs, usePrefs, type ChoiceKey, type ToggleKey } from '../prefs';
import { ROLE_LABEL } from '../util';

const TABS = [['izgled', 'Izgled'], ['rad', 'Rad aplikacije'], ['obavijesti', 'Obavijesti'], ['racun', 'Račun']] as const;

export default function Settings() {
  const { user, logout } = useAuth();
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('izgled');
  return (
    <div className="stack">
      <div>
        <h1>Postavke i izgled</h1>
        {tab !== 'racun' && <p className="muted">Promjene vrijede odmah i pamte se na ovom uređaju{tab === 'obavijesti' ? ', osim emaila koji vrijedi za cijeli račun' : ''}.</p>}
      </div>
      <div className="tabs" role="tablist" style={{ marginBottom: 0 }}>
        {TABS.map(([t, label]) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{label}</button>)}
      </div>
      {tab === 'izgled' && <><ThemeCard /><ColorsCard /><LookCard /></>}
      {tab === 'rad' && <BehaviourCards />}
      {tab === 'obavijesti' && <><ToastsCard /><NotificationsCard /></>}
      {tab === 'racun' && (
        <>
          <div className="card">
            <h2>Račun</h2>
            <p>{user?.name} · {user?.email}<br /><span className="badge">{user && ROLE_LABEL[user.role]}</span></p>
            <button onClick={logout}>Odjava</button>
          </div>
          <DeleteAccountCard />
        </>
      )}
      {tab !== 'racun' && (
        <div>
          <button onClick={() => { if (confirm('Vratiti sve postavke izgleda, rada i skočnih poruka na zadano? Tema i vlastite boje ostaju.')) resetPrefs(); }}>
            <Icon name="refresh" /> Vrati sve na zadano
          </button>
        </div>
      )}
    </div>
  );
}

/** Uključeno/isključeno. */
function Toggle({ k, label, hint, disabled }: { k: ToggleKey; label: string; hint?: string; disabled?: boolean }) {
  const prefs = usePrefs();
  return (
    <label className="toggle">
      <input type="checkbox" checked={prefs[k]} disabled={disabled} onChange={(e) => setPrefs({ [k]: e.target.checked })} />
      <span>{label}{hint && <span className="hint small muted">{hint}</span>}</span>
    </label>
  );
}

/** Odabir s popisa iz CHOICES. */
function Choice({ k, label, hint, disabled }: { k: ChoiceKey; label: string; hint?: string; disabled?: boolean }) {
  const prefs = usePrefs();
  const options = CHOICES[k];
  return (
    <label>{label}
      <select value={String(prefs[k])} disabled={disabled}
        onChange={(e) => setPrefs({ [k]: options.find(([v]) => String(v) === e.target.value)![0] })}>
        {options.map(([v, text]) => <option key={v} value={String(v)}>{text}</option>)}
      </select>
      {hint && <span className="hint small">{hint}</span>}
    </label>
  );
}

function ThemeCard() {
  const { theme, active, setTheme } = useTheme();
  return (
    <div className="card stack">
      <h2>Tema</h2>
      <div className="theme-grid">
        {THEMES.map((t) => (
          <button key={t.id} className="theme-opt" aria-pressed={theme === t.id} onClick={() => setTheme(t.id)}>
            <span className="swatch"><i style={{ background: t.swatch[0] }} /><i style={{ background: t.swatch[1] }} /></span>
            <strong>{t.name}</strong>
          </button>
        ))}
      </div>
      <Toggle k="autoDark" label="Prati tamni način uređaja" hint="Kad je uređaj u tamnom načinu, koristi se Tamna tema, a inače ona koju odabereš." />
      {active !== theme && <div className="alert info">Uređaj je u tamnom načinu, pa se sada prikazuje Tamna tema.</div>}
    </div>
  );
}

function LookCard() {
  return (
    <div className="card stack">
      <h2>Tekst i raspored</h2>
      <div className="settings-grid">
        <Choice k="textSize" label="Veličina teksta" />
        <Choice k="font" label="Pismo" />
        <Choice k="density" label="Razmaci" hint="Zbijeno prikazuje više redaka odjednom." />
        <Choice k="corners" label="Rubovi kartica i gumba" />
        <Choice k="width" label="Širina stranice" hint="Cijeli zaslon pomaže kod širokih tablica i kalendara." />
        <Choice k="motion" label="Animacije" />
      </div>
    </div>
  );
}

function BehaviourCards() {
  const prefs = usePrefs();
  const { user } = useAuth();
  return (
    <>
      <div className="card stack">
        <h2>Općenito</h2>
        <div className="settings-grid">
          <label>Stranica pri otvaranju
            <select value={prefs.startPage} onChange={(e) => setPrefs({ startPage: e.target.value })}>
              {navFor(user?.role).map((n) => <option key={n.to} value={n.to}>{n.label}</option>)}
            </select>
            <span className="hint small">Vrijedi kad otvoriš aplikaciju bez poveznice na određenu stranicu.</span>
          </label>
          <Choice k="leagueTab" label="Liga se otvara na kartici" hint="Ako je liga nema, otvara se prva." />
          <Choice k="maps" label="Karte za lokacije" />
          <Toggle k="dataSaver" label="Štedi podatke" hint="Rezultati uživo, termini i obavijesti osvježavaju se četiri puta rjeđe." />
        </div>
      </div>
      <div className="card stack">
        <h2>Početna stranica</h2>
        <div className="settings-grid">
          <Toggle k="dashStats" label="Brojke na vrhu" />
          <Toggle k="dashApplications" label="Prijave ekipa" />
          <Toggle k="dashMatches" label="Nadolazeće utakmice" />
          <Choice k="dashMatchCount" label="Najviše utakmica na popisu" disabled={!prefs.dashMatches} />
        </div>
      </div>
      <div className="card stack">
        <h2>Termini</h2>
        <div className="settings-grid">
          <Choice k="calFrom" label="Kalendar počinje u" />
          <Choice k="calTo" label="Kalendar završava u" />
          <Choice k="bookingMinutes" label="Uobičajeno trajanje rezervacije" />
          <Toggle k="rememberVenue" label="Zapamti zadnji teren" hint="Termini se otvaraju na terenu koji si zadnji odabrao/la." />
        </div>
      </div>
      <div className="card stack">
        <div><h2>Igraj</h2><p className="muted">Početne vrijednosti; na svakoj utakmici ih i dalje možeš promijeniti.</p></div>
        <div className="settings-grid">
          <label>Sport<input value={prefs.gameSport} maxLength={40} placeholder="nogomet" onChange={(e) => setPrefs({ gameSport: e.target.value })} /></label>
          <Choice k="gamePlayers" label="Treba igrača" />
          <Choice k="gameMinutes" label="Trajanje utakmice" />
          <Choice k="gameRadius" label="Traži utakmice u krugu od" />
          <Choice k="availableHours" label="Dostupan/na sam" />
        </div>
      </div>
    </>
  );
}

function ToastsCard() {
  const { toasts } = usePrefs();
  return (
    <div className="card stack">
      <h2><Icon name="bell" /> Skočne poruke</h2>
      <Toggle k="toasts" label="Prikaži poruku kad stigne obavijest" hint="Obavijesti se i bez toga skupljaju u zvoncu." />
      <div className="settings-grid">
        <Choice k="toastPosition" label="Mjesto na zaslonu" disabled={!toasts} />
        <Choice k="toastSeconds" label="Koliko dugo ostaje" disabled={!toasts} />
        <Toggle k="toastSound" label="Zvuk uz poruku" hint="Preglednik ga pušta tek nakon prvog klika na stranici." disabled={!toasts} />
        <Toggle k="titleCount" label="Broj nepročitanih u naslovu kartice" hint="Npr. (2) TerenLiga, vidi se i dok radiš nešto drugo." />
      </div>
      <strong>Poruka iskače za</strong>
      <div className="settings-grid">
        <Toggle k="toastMatches" label="Utakmice lige" hint="Raspored, podsjetnici i rezultati." disabled={!toasts} />
        <Toggle k="toastGames" label="Igraj" hint="Pozivi, odgovori i promjene." disabled={!toasts} />
        <Toggle k="toastApplications" label="Prijave ekipa" disabled={!toasts} />
        <Toggle k="toastOther" label="Ostalo" hint="Slobodni termini i oštećena oprema." disabled={!toasts} />
      </div>
      <div><button disabled={!toasts} onClick={() => window.dispatchEvent(new Event(TOAST_PREVIEW))}>Isprobaj</button></div>
    </div>
  );
}

/** Vlastita glavna i sporedna boja; promjena se odmah vidi u cijeloj aplikaciji. */
function ColorsCard() {
  const { active, colors, setColors } = useTheme();
  const current = colors ?? themeColors(active);
  return (
    <div className="card stack">
      <div>
        <h2><Icon name="palette" /> Vlastite boje</h2>
        <p className="muted">Tema iznad određuje pozadinu, a ovdje biraš boje koje idu preko nje. Ako je boja preblijeda ili pretamna za tekst, nijansa teksta se sama prilagodi.</p>
      </div>
      <div className="color-picks">
        <label className="color-pick">
          <input type="color" value={current.primary} onChange={(e) => setColors({ ...current, primary: e.target.value })} />
          <span><strong>Glavna boja</strong><span className="small muted"> gumbi, poveznice, oznake</span><code className="small">{current.primary}</code></span>
        </label>
        <label className="color-pick">
          <input type="color" value={current.secondary} onChange={(e) => setColors({ ...current, secondary: e.target.value })} />
          <span><strong>Sporedna boja</strong><span className="small muted"> crte i ukrasi</span><code className="small">{current.secondary}</code></span>
        </label>
      </div>
      <div><button onClick={() => setColors(null)} disabled={!colors}><Icon name="refresh" /> Vrati boje teme</button></div>
    </div>
  );
}

/** Email obavijesti: podsjetnik na utakmicu i promjena termina/dvorane. */
function NotificationsCard() {
  const { user, setCurrentUser } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const on = user?.notify_email !== false;

  async function toggle(next: boolean) {
    setBusy(true); setError('');
    try { setCurrentUser(await patch<User>('/auth/me/preferences', { notifyEmail: next })); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <div className="card">
      <h2><Icon name="mail" /> Email obavijesti</h2>
      <p className="muted">Podsjetnik dan prije utakmice i obavijest o promjeni termina ili dvorane. Email stiže i kad nisi u aplikaciji.</p>
      <label className="check">
        <input type="checkbox" checked={on} disabled={busy} onChange={(e) => toggle(e.target.checked)} />
        <span>Šalji mi obavijesti na {user?.email}</span>
      </label>
      <ErrorBox msg={error} />
    </div>
  );
}

/** Brisanje računa: lozinka -> mail s poveznicom -> potvrda na stranici /brisanje-racuna. */
function DeleteAccountCard() {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try { setSentTo((await post<{ email: string }>('/auth/delete-account', { password })).email); setPassword(''); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <div className="card danger-zone">
      <h2>Brisanje računa</h2>
      {sentTo ? (
        <div className="alert info"><Icon name="mail" /> <span>Poslali smo mail na <strong>{sentTo}</strong>. Otvori poveznicu iz maila (vrijedi 1 sat) i potvrdi brisanje.</span></div>
      ) : !open ? (
        <>
          <p className="muted">Trajno briše tvoj račun: ime i email se uklanjaju, a buduće rezervacije otkazuju. Brisanje potvrđuješ poveznicom iz maila.</p>
          <div><button className="danger" onClick={() => setOpen(true)}><Icon name="trash" /> Obriši račun…</button></div>
        </>
      ) : (
        <form className="stack" onSubmit={submit}>
          <p className="muted">Za nastavak upiši lozinku. Zatim ti šaljemo mail s poveznicom za konačno brisanje.</p>
          <label>Lozinka<PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" /></label>
          <ErrorBox msg={error} />
          <div className="row">
            <button className="danger-solid" disabled={busy || !password}>Pošalji mail za potvrdu</button>
            <button type="button" onClick={() => { setOpen(false); setError(''); setPassword(''); }}>Odustani</button>
          </div>
        </form>
      )}
    </div>
  );
}
