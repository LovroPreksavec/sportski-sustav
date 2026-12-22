import { useEffect, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { Icon } from './Icon';

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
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
