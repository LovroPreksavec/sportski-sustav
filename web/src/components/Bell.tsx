import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { get, post, type Notification, type Notifications } from '../api';
import { Icon } from './Icon';

const POLL_MS = 60_000;

/** "prije 5 min", "jučer u 18:05"… */
function ago(iso: string) {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 1) return 'upravo';
  if (min < 60) return `prije ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `prije ${h} h`;
  return new Date(iso).toLocaleString('hr-HR', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/**
 * Zvonce u gornjoj traci: broj nepročitanih i popis zadnjih obavijesti.
 * Broj se osvježava svaku minutu i kad se kartica preglednika vrati u fokus.
 */
export default function Bell() {
  const nav = useNavigate();
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<Notification[] | null>(null);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const refreshCount = useCallback(() => {
    get<{ unread: number }>('/notifications?count=1').then((r) => setUnread(r.unread)).catch(() => undefined);
  }, []);

  useEffect(() => {
    refreshCount();
    const t = setInterval(refreshCount, POLL_MS);
    const onFocus = () => { if (document.visibilityState === 'visible') refreshCount(); };
    document.addEventListener('visibilitychange', onFocus);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onFocus); };
  }, [refreshCount]);

  useEffect(() => {
    if (!open) return;
    get<Notifications>('/notifications').then((r) => { setItems(r.items); setUnread(r.unread); }).catch(() => setItems([]));
    const onDown = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
  }, [open]);

  async function openItem(n: Notification) {
    setOpen(false);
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
    </div>
  );
}
