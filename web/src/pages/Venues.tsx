import { useState, type FormEvent } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { del, get, patch, post, type Venue } from '../api';
import { Empty, ErrorBox, Loading } from '../components/ui';
import { useLoad } from '../util';
import { Icon } from '../components/Icon';

export default function Venues() {
  const venues = useLoad(() => get<Venue[]>('/venues'), []);
  const [f, setF] = useState({ name: '', kind: 'teren', location: '' });
  const [error, setError] = useState('');

  async function add(e: FormEvent) {
    e.preventDefault(); setError('');
    try { await post('/venues', { ...f, location: f.location || null }); setF({ ...f, name: '', location: '' }); venues.reload(); }
    catch (err) { setError((err as Error).message); }
  }
  async function toggle(v: Venue) { await patch(`/venues/${v.id}`, { active: !v.active }); venues.reload(); }
  async function remove(v: Venue) {
    if (!confirm(`Obrisati "${v.name}" i sve njegove rezervacije?`)) return;
    await del(`/venues/${v.id}`); venues.reload();
  }
  return (
    <div className="stack">
      <div className="row between no-print"><h1>Tereni i QR kodovi</h1><button onClick={() => window.print()}><Icon name="printer" /> Ispiši QR kodove</button></div>
      <form className="card no-print" onSubmit={add}>
        <div className="form-grid">
          <label>Naziv<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} /></label>
          <label>Vrsta<select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
            <option>teren</option><option>dvorana</option><option>igralište</option><option>bazen</option></select></label>
          <label>Lokacija<input value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} /></label>
          <button className="primary">Dodaj</button>
        </div>
      </form>
      <ErrorBox msg={error || venues.error} />
      {venues.loading ? <Loading /> : !venues.data?.length ? <Empty>Dodajte prvi teren.</Empty> : (
        <div className="grid">
          {venues.data.map((v) => (
            <div key={v.id} className="card qr-sheet" style={{ textAlign: 'center', opacity: v.active ? 1 : .6 }}>
              <h3>{v.name}</h3>
              <div className="muted small">{v.kind}{v.location ? ` · ${v.location}` : ''}</div>
              {/* Sadržaj QR koda je tajni token terena – mobilna aplikacija ga skenira za check-in. */}
              <div style={{ background: '#fff', padding: 12, borderRadius: 12, display: 'inline-block', margin: '.75rem 0' }}>
                <QRCodeSVG value={v.qr_token ?? ''} size={160} />
              </div>
              <div className="row no-print" style={{ justifyContent: 'center' }}>
                <button className="sm" onClick={() => toggle(v)}>{v.active ? 'Deaktiviraj' : 'Aktiviraj'}</button>
                <button className="sm danger" onClick={() => remove(v)}>Obriši</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
