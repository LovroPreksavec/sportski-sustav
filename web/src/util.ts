import { useCallback, useEffect, useState } from 'react';

export const fmtDateTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('hr-HR', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
export const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('hr-HR', { hour: '2-digit', minute: '2-digit' });
export const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('hr-HR', { weekday: 'long', day: 'numeric', month: 'long' });

/** Vrijednost za <input type="datetime-local"> iz ISO stringa (lokalno vrijeme). */
export const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};
export const fromLocalInput = (v: string) => new Date(v).toISOString();
export const isoDay = (d: Date) => {
  const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10);
};

/** Dohvat podataka s ponovnim učitavanjem (i opcionalnim osvježavanjem u intervalu – "uživo"). */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = [], pollMs?: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(() => fn().then((d) => { setData(d); setError(''); }).catch((e: Error) => setError(e.message)).finally(() => setLoading(false)), deps);
  useEffect(() => {
    setLoading(true);
    run();
    if (!pollMs) return;
    const t = setInterval(run, pollMs);
    return () => clearInterval(t);
  }, [run, pollMs]);
  return { data, error, loading, reload: run, setData };
}

export const SEVERITY: Record<string, string> = { minor: 'Manje', major: 'Ozbiljno', unusable: 'Neuporabljivo' };

/** Linije u koje se slažu igrači; iz njih se čita formacija (vratar nije njezin dio). */
export const POSITION_LABEL: Record<string, string> = { GK: 'Vratar', DEF: 'Obrana', MID: 'Vezni red', FWD: 'Napad' };
/** Linije odozgo prema dolje, kao na terenu: napad, vezni red, obrana, vratar. Istim se redom i broje. */
export const PITCH_LINES = ['FWD', 'MID', 'DEF', 'GK'] as const;
export const POSITION_SHORT: Record<string, string> = { GK: 'VR', DEF: 'OBR', MID: 'VEZ', FWD: 'NAP' };
/**
 * Oznaka sezone: "2026/27" ako je upisana, inače godina.
 * Izdanja istog turnira razlikuju se upravo po njoj.
 */
export const seasonLabel = (s: { season: number; seasonLabel?: string | null; season_label?: string | null }) =>
  s.seasonLabel ?? s.season_label ?? String(s.season);

/**
 * Ime ekipe u utakmici. U eliminaciji se ekipa često još ne zna, pa umjesto imena stoji
 * odakle stiže: pobjednik ranije utakmice ili mjesto s tablice ligaške faze.
 */
export const sideName = (
  m: { home_name?: string | null; away_name?: string | null; home_seed?: number | null; away_seed?: number | null },
  side: 'home' | 'away',
) => m[`${side}_name`] ?? (m[`${side}_seed`] ? `${m[`${side}_seed`]}. s tablice` : 'još se ne zna');

/** Način igranja turnira, za prikaz. */
export const FORMAT_LABEL: Record<string, string> = {
  league: 'Liga', knockout: 'Eliminacija', hybrid: 'Liga + eliminacija',
};
export const FORMAT_HINT: Record<string, string> = {
  league: 'Svatko igra protiv svakoga; pobjednik je prvi na tablici.',
  knockout: 'Tko izgubi, ispada. Gubitnici polufinala mogu igrati za 3. mjesto.',
  hybrid: 'Velika ligaška faza u kojoj svaka ekipa odigra zadani broj utakmica, a najbolji prelaze u eliminaciju.',
};
/** Preglednost turnira, za prikaz. */
export const VISIBILITY_LABEL: Record<string, string> = {
  public: 'Javno', private: 'Privatno', link: 'Preko poveznice',
};
export const VISIBILITY_HINT: Record<string, string> = {
  public: 'Turnir je na popisu i vidi ga svatko.',
  private: 'Vide ga samo voditelj i sudionici (kapetani prijavljenih ekipa, prijavitelji i suci).',
  link: 'Nije na popisu, ali ga otvara svatko tko ima poveznicu.',
};

/** Format ekipe iz postavki lige, npr. 10+1. */
export const teamFormat = (l: { outfield_players: number; has_goalkeeper: boolean }) =>
  `${l.outfield_players}+${l.has_goalkeeper ? 1 : 0}`;

export const APPLICATION_STATUS: Record<string, [string, string]> = {
  pending: ['warn', 'Čeka odluku'], approved: ['ok', 'Prihvaćena'],
  rejected: ['danger', 'Odbijena'], withdrawn: ['', 'Povučena'],
};

/** Veličina datoteke u čitljivom obliku. */
export const fmtBytes = (n: number) => n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} kB`;
export const ROLE_LABEL: Record<string, string> = { viewer: 'Korisnik', organizer: 'Organizator', captain: 'Kapetan', referee: 'Sudac' };

/** Iznos s valutom, npr. 50 EUR -> "50,00 €". Nepoznata valuta -> "50,00 XYZ". */
export function fmtMoney(amount: number, currency = 'EUR') {
  try { return new Intl.NumberFormat('hr-HR', { style: 'currency', currency }).format(amount); }
  catch { return `${amount.toFixed(2)} ${currency}`; }
}
