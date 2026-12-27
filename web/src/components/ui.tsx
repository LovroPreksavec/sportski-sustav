import { useEffect, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { Icon } from './Icon';
import type { Match } from '../api';
import { fmtKickoff, fmtMinute, isLive, liveMinute, useNow } from '../util';

/** `wide`: široki prozor za obrasce s tablicom (npr. prijava ekipe sa sastavom); na uskom ekranu ide preko cijele stranice. */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="row between"><h2>{title}</h2><button className="sm" onClick={onClose} aria-label="Zatvori"><Icon name="close" /></button></div>
        {children}
      </div>
    </div>
  );
}

export const ErrorBox = ({ msg }: { msg: string }) => (msg ? <div className="alert error" role="alert">{msg}</div> : null);
export const Empty = ({ children }: { children: ReactNode }) => <div className="empty">{children}</div>;
export const Loading = () => <div className="empty">Učitavanje…</div>;

export function StatusBadge({ status }: { status: 'scheduled' | 'live' | 'finished' }) {
  if (status === 'live') return <span className="badge live">UŽIVO</span>;
  if (status === 'finished') return <span className="badge ok">Završeno</span>;
  return <span className="badge">Zakazano</span>;
}

/**
 * Stanje utakmice za popise, da se brzim pogledom vidi što je s njom: najavljeni početak
 * ("počinje u 18:15"), minuta utakmice u tijeku (UŽIVO · 45+2') ili poluvrijeme.
 */
export function MatchStatus({ m }: { m: Pick<Match, 'status' | 'kickoff_at' | 'halftime_at' | 'second_half_at' | 'match_minutes'> }) {
  const now = useNow(30000);
  if (isLive(m, now)) {
    const x = liveMinute(m, now);
    return <span className="badge live">UŽIVO{x ? ` · ${x === 'halftime' ? 'poluvrijeme' : fmtMinute(x.minute, x.added)}` : ''}</span>;
  }
  if (m.status === 'scheduled' && m.kickoff_at) {
    return <span className="badge kickoff" title="Najavljeni početak utakmice">počinje {fmtKickoff(m.kickoff_at)}</span>;
  }
  return <StatusBadge status={m.status} />;
}

/** Polje za lozinku s gumbom za prikaz/skrivanje. */
export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [show, setShow] = useState(false);
  return (
    <span className="pw-field">
      <input {...props} type={show ? 'text' : 'password'} />
      <button type="button" className="pw-toggle" onClick={() => setShow((s) => !s)}
        aria-label={show ? 'Sakrij lozinku' : 'Prikaži lozinku'} aria-pressed={show} title={show ? 'Sakrij lozinku' : 'Prikaži lozinku'}>
        <Icon name={show ? 'eyeOff' : 'eye'} />
      </button>
    </span>
  );
}

/** Tekst iznosa -> broj. Prazno polje (ili samo decimalni zarez) znači 0. */
const parseMoney = (text: string) => {
  const s = text.replace(',', '.').trim();
  return s === '' || s === '.' ? 0 : Number(s);
};

/** Broj -> tekst za polje: 0 ostaje prazno, 12.5 postaje "12,5". */
const moneyText = (n: number) => (n ? String(n).replace('.', ',') : '');

/** Dopušteno dok se tipka: znamenke i najviše dvije decimale. */
const MONEY_RE = /^\d*(?:[.,]\d{0,2})?$/;

/**
 * Polje za novčani iznos (kotizacija, uplata). Za razliku od <input type="number">
 * drži tekst, pa se nula može izbrisati i ne ostaje zalijepljena ispred upisanog
 * broja; nema ni brojača sa strelicama, koji se za iznose kretao po sitnom koraku.
 * Prazno polje znači 0.
 */
export function MoneyInput({ value, onChange, currency, style, max = 1_000_000, ...rest }: {
  value: number;
  onChange: (v: number) => void;
  currency?: string;
  /** Gornja granica koju prihvaća i poslužitelj. */
  max?: number;
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'max'>) {
  const [text, setText] = useState(() => moneyText(value));
  const [seen, setSeen] = useState(value);
  // Vrijednost može stići i izvana (npr. gumb "Plaćeno 20 €") – tada uskladi tekst.
  // Dok se tipka, tekst i vrijednost već govore isto, pa se upisano ne prepisuje.
  if (seen !== value) {
    setSeen(value);
    if (parseMoney(text) !== value) setText(moneyText(value));
  }

  return (
    <span className="money-field" style={style}>
      <input {...rest} type="text" inputMode="decimal" autoComplete="off" value={text}
        onChange={(e) => {
          const raw = e.target.value.replace(/^0+(?=\d)/, '');   // "05" -> "5"
          if (!MONEY_RE.test(raw) || parseMoney(raw) > max) return;   // slova, treća decimala, prevelik iznos
          setText(raw);
          onChange(parseMoney(raw));
        }}
        onBlur={(e) => { setText((t) => t.replace(/[.,]$/, '')); rest.onBlur?.(e); }} />
      {currency && <span className="money-cur">{currency}</span>}
    </span>
  );
}
