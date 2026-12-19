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
export const ROLE_LABEL: Record<string, string> = { organizer: 'Organizator', captain: 'Kapetan', referee: 'Sudac' };

/** Iznos s valutom, npr. 50 EUR -> "50,00 €". Nepoznata valuta -> "50,00 XYZ". */
export function fmtMoney(amount: number, currency = 'EUR') {
  try { return new Intl.NumberFormat('hr-HR', { style: 'currency', currency }).format(amount); }
  catch { return `${amount.toFixed(2)} ${currency}`; }
}
