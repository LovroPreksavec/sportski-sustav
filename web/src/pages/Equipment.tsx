import { useState, type FormEvent } from 'react';
import { del, get, patch, post, type DamageReport, type Equipment as Eq } from '../api';
import { useAuth } from '../auth';
import { Empty, ErrorBox, Loading, Modal } from '../components/ui';
import { fmtDateTime, SEVERITY, useLoad } from '../util';

export default function Equipment() {
  const { user } = useAuth();
  const org = user?.role === 'organizer';
  const eq = useLoad(() => get<Eq[]>('/equipment'), []);
  const reports = useLoad(() => get<DamageReport[]>('/damage-reports'), []);
  const [f, setF] = useState({ name: '', category: 'lopte', quantity: 1 });
  const [report, setReport] = useState<Eq | null>(null);
  const [error, setError] = useState('');

  const reload = () => { eq.reload(); reports.reload(); };
  async function add(e: FormEvent) {
    e.preventDefault(); setError('');
    try { await post('/equipment', f); setF({ ...f, name: '' }); reload(); } catch (err) { setError((err as Error).message); }
  }
  async function resolve(r: DamageReport) { await patch(`/damage-reports/${r.id}/resolve`, {}); reload(); }
  async function remove(e: Eq) { if (confirm(`Obrisati "${e.name}"?`)) { await del(`/equipment/${e.id}`); reload(); } }

  return (
    <div className="stack">
      <h1>Oprema i oštećenja</h1>
      <ErrorBox msg={error || eq.error} />
      {org && (
        <form className="card" onSubmit={add}>
          <div className="form-grid">
            <label>Naziv<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required minLength={2} /></label>
            <label>Kategorija<input value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /></label>
            <label>Količina<input type="number" min={0} value={f.quantity} onChange={(e) => setF({ ...f, quantity: +e.target.value })} /></label>
            <button className="primary">Dodaj opremu</button>
          </div>
        </form>
      )}
      {eq.loading ? <Loading /> : !eq.data?.length ? <Empty>Nema evidentirane opreme.</Empty> : (
        <div className="card table-wrap"><table>
          <thead><tr><th>Oprema</th><th>Kategorija</th><th className="num">Kol.</th><th>Stanje</th><th /></tr></thead>
          <tbody>{eq.data.map((e) => (
            <tr key={e.id}>
              <td><strong>{e.name}</strong></td><td className="muted">{e.category}</td><td className="num">{e.quantity}</td>
              <td>{e.status === 'ok' ? <span className="badge ok">Ispravno</span> : e.status === 'damaged' ? <span className="badge danger">Oštećeno</span> : <span className="badge">Povučeno</span>}
                {e.open_reports > 0 && <span className="small muted"> · {e.open_reports} otv.</span>}</td>
              <td className="row"><button className="sm" onClick={() => setReport(e)}>Prijavi oštećenje</button>
                {org && <button className="sm danger" onClick={() => remove(e)}>Obriši</button>}</td>
            </tr>))}</tbody>
        </table></div>
      )}

      <div className="card">
        <h2>Prijave oštećenja</h2>
        {!reports.data?.length ? <Empty>Nema prijava.</Empty> : reports.data.map((r) => (
          <div key={r.id} className="row between" style={{ padding: '.5rem 0', borderBottom: '1px solid var(--border)' }}>
            <div><strong>{r.equipment_name}</strong> – {r.description}
              <div className="small muted">{r.reporter_name} · {fmtDateTime(r.created_at)}</div></div>
            <div className="row">
              <span className={`badge ${r.severity === 'minor' ? 'warn' : 'danger'}`}>{SEVERITY[r.severity]}</span>
              {r.status === 'open' ? (org ? <button className="sm primary" onClick={() => resolve(r)}>Označi popravljeno</button> : <span className="badge warn">Otvoreno</span>)
                : <span className="badge ok">Riješeno</span>}
            </div>
          </div>))}
      </div>
      {report && <ReportModal item={report} onClose={() => setReport(null)} onDone={() => { setReport(null); reload(); }} />}
    </div>
  );
}

function ReportModal({ item, onClose, onDone }: { item: Eq; onClose: () => void; onDone: () => void }) {
  const [description, setDescription] = useState('');
  const [severity, setSeverity] = useState('minor');
  const [error, setError] = useState('');
  async function send(e: FormEvent) {
    e.preventDefault();
    try { await post(`/equipment/${item.id}/damage`, { description, severity }); onDone(); } catch (err) { setError((err as Error).message); }
  }
  return (
    <Modal title={`Oštećenje: ${item.name}`} onClose={onClose}>
      <form className="stack" onSubmit={send}>
        <label>Što je oštećeno?<textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} required minLength={3} /></label>
        <label>Ozbiljnost<select value={severity} onChange={(e) => setSeverity(e.target.value)}>
          <option value="minor">Manje (može se koristiti)</option><option value="major">Ozbiljno</option><option value="unusable">Neuporabljivo</option></select></label>
        <ErrorBox msg={error} />
        <button className="primary">Pošalji prijavu</button>
      </form>
    </Modal>
  );
}
