import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { get, post, type Notification, type Notifications } from '../api';
import { useAuth } from '../auth';
import { getPrefs, usePrefs, type ToggleKey } from '../prefs';
import { chime } from '../sound';
import { pollEvery } from '../util';
import { Icon } from './Icon';

const POLL_MS = 15_000;
const MAX_TOASTS = 3;

/** Gumb "Isprobaj" u Postavkama javlja se zvoncu ovim događajem. */
export const TOAST_PREVIEW = 'toast-preview';
const APP_TITLE = document.title;

/** Postavka koja uključuje skočnu poruku za vrstu obavijesti. */
const toastKey = (kind: string): ToggleKey =>
  kind.startsWith('game_') ? 'toastGames' : kind.startsWith('application') ? 'toastApplications'
    : kind.startsWith('match_') || kind === 'result' ? 'toastMatches' : 'toastOther';

/** "prije 5 min", "jučer u 18:05"… */
function ago(iso: string) {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 1) return 'upravo';
  if (min < 60) return `prije ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `prije ${h} h`;
  return new Date(iso).toLocaleString('hr-HR', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Skočna poruka o novoj obavijesti. Nestaje sama, osim dok je miš ili fokus na njoj. */
function Toast({ n, onOpen, onClose }: { n: Notification; onOpen: (n: Notification) => void; onClose: (id: string) => void }) {
  const [paused, setPaused] = useState(false);
  const { toastSeconds } = usePrefs();
  useEffect(() => {
    if (paused || !toastSeconds) return;                       // 0 = ostaje dok je korisnik ne zatvori
    const t = setTimeout(() => onClose(n.id), toastSeconds * 1000);
    return () => clearTimeout(t);
  }, [paused, toastSeconds, n.id, onClose]);

  return (
    <div className="toast" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
      <span className="toast-ico"><Icon name="bell" /></span>
      <button className="toast-body" onClick={() => onOpen(n)}>
        <strong>{n.title}</strong>
        {n.body && <span className="small">{n.body}</span>}
      </button>
      <button className="toast-close" onClick={() => onClose(n.id)} aria-label="Zatvori obavijest"><Icon name="close" size={16} /></button>
    </div>
  );
}

/**
 * Zvonce u gornjoj traci: broj nepročitanih, popis zadnjih obavijesti i skočna poruka kad stigne nova.
 * Osvježava se svakih 15 s (uz štednju podataka svaku minutu) dok je kartica preglednika vidljiva i čim se vrati u fokus.
 */
export default function Bell() {
  const nav = useNavigate();
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<Notification[] | null>(null);
  const [open, setOpen] = useState(false);
  const { toastPosition, titleCount, dataSaver } = usePrefs();
  const [toasts, setToasts] = useState<Notification[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const openRef = useRef(false);
  // Vrijeme zadnje viđene obavijesti. Pamti se po korisniku, da osvježavanje stranice ne ponovi stare poruke.
  const seenKey = `notif-seen:${useAuth().user?.id}`;

  const closeToast = useCallback((id: string) => setToasts((xs) => xs.filter((x) => x.id !== id)), []);

  const show = useCallback((fresh: Notification[]) => {
    setToasts((xs) => [...fresh, ...xs].slice(0, MAX_TOASTS));
    if (getPrefs().toastSound) chime();
  }, []);

  const refresh = useCallback(async () => {
    const r = await get<Notifications>('/notifications');
    setItems(r.items);
    setUnread(r.unread);
    const seen = localStorage.getItem(seenKey);
    const newest = r.items[0]?.createdAt ?? '';
    if (seen === null || newest > seen) localStorage.setItem(seenKey, newest);
    if (seen === null || openRef.current) return;             // prvi put samo zapamti; otvoren popis već sve prikazuje
    const prefs = getPrefs();
    const fresh = r.items.filter((n) => !n.read && n.createdAt > seen && prefs.toasts && prefs[toastKey(n.kind)]);
    if (fresh.length) show(fresh);
  }, [seenKey, show]);

  useEffect(() => {
    const preview = () => show([{
      id: `preview-${Date.now()}`, kind: 'preview', title: 'Ovako izgleda nova obavijest',
      body: 'Ovo je samo proba.', link: null, createdAt: new Date().toISOString(), read: true,
    }]);
    window.addEventListener(TOAST_PREVIEW, preview);
    return () => window.removeEventListener(TOAST_PREVIEW, preview);
  }, [show]);

  useEffect(() => {
    document.title = titleCount && unread ? `(${unread}) ${APP_TITLE}` : APP_TITLE;
    return () => { document.title = APP_TITLE; };
  }, [titleCount, unread]);

  useEffect(() => {
    const poll = () => { if (document.visibilityState === 'visible') refresh().catch(() => undefined); };
    poll();
    const t = setInterval(poll, pollEvery(POLL_MS));
    document.addEventListener('visibilitychange', poll);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', poll); };
  }, [refresh, dataSaver]);

  useEffect(() => {
    openRef.current = open;
    if (!open) return;
    setToasts([]);
    refresh().catch(() => setItems((xs) => xs ?? []));
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [open, refresh]);

  async function openItem(n: Notification) {
    setOpen(false);
    closeToast(n.id);
    if (!n.read) {
      setItems((xs) => xs?.map((x) => (x.id === n.id ? { ...x, read: true } : x)) ?? null);
      post<{ unread: number }>('/notifications/read', { ids: [n.id] }).then((r) => setUnread(r.unread)).catch(() => undefined);
    }
    if (n.link) nav(n.link);
  }
  async function readAll() {
    const r = await post<{ unread: number }>('/notifications/read', {});
    setUnread(r.unread);
    setItems((xs) => xs?.map((x) => ({ ...x, read: true })) ?? null);
  }

  return (
    <div className="bell" ref={box}>
      <button className="bell-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog"
        aria-label={unread ? `Obavijesti, nepročitano: ${unread}` : 'Obavijesti'}>
        <Icon name="bell" size={20} />
        {unread > 0 && <span className="bell-count" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="bell-panel" role="dialog" aria-label="Obavijesti">
          <header>
            <strong>Obavijesti</strong>
            {unread > 0 && <button className="link small" onClick={readAll}>Označi sve kao pročitano</button>}
          </header>
          {items === null && <div className="empty">Učitavanje…</div>}
          {items?.length === 0 && <div className="empty">Nema obavijesti.</div>}
          {items?.map((n) => (
            <button key={n.id} className={`bell-item${n.read ? '' : ' unread'}`} onClick={() => openItem(n)}>
              <strong>{n.title}</strong>
              {n.body && <span className="small">{n.body}</span>}
              <span className="small muted">{ago(n.createdAt)}</span>
            </button>
          ))}
        </div>
      )}
      {/* Izvan gornje trake, da poruka bude vidljiva i iznad otvorenog prozora. */}
      {createPortal(
        <div className={`toasts ${toastPosition} no-print`} role="status">
          {toasts.map((n) => <Toast key={n.id} n={n} onOpen={openItem} onClose={closeToast} />)}
        </div>, document.body)}
    </div>
  );
}
