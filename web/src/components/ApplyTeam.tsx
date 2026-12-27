import { useState, type FormEvent } from 'react';
import { get, post, upload, type League, type Position, type Team, type TeamApplication, type User } from '../api';
import { useAuth } from '../auth';
import { ErrorBox, Modal } from './ui';
import { Icon } from './Icon';
import { fmtMoney, POSITION_LABEL, teamFormat, useLoad } from '../util';

// Redom kao na terenu i u brojanju: napad, vezni red, obrana, vratar.
const POSITIONS: Position[] = ['FWD', 'MID', 'DEF', 'GK'];
const MAX_DOC_BYTES = 5 * 1024 * 1024;
const DOC_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'];

interface Row { name: string; position: Position; shirtNumber: string; starter: boolean }
const newRow = (): Row => ({ name: '', position: 'MID', shirtNumber: '', starter: true });

/**
 * Prijava ekipe na natjecanje: naziv ekipe (ili postojeća), sastav i, kad se naplaćuje
 * kotizacija, potvrda uplate. Prijavitelj time postaje kapetan te ekipe.
 */
export default function ApplyTeam({ league, onClose, onDone }: { league: League; onClose: () => void; onDone: () => void }) {
  const { user, setCurrentUser } = useAuth();
  const teams = useLoad(() => get<Team[]>('/teams'), []);
  const mine = (teams.data ?? []).filter((t) => t.captain_id === user?.id);
  const [teamId, setTeamId] = useState('');
  const [teamName, setTeamName] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [rows, setRows] = useState<Row[]>([newRow()]);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const fmt = teamFormat(league);
  const filled = rows.filter((r) => r.name.trim().length >= 2);
  const starters = filled.filter((r) => r.starter).length;

  function pickFile(f: File | null) {
    setError('');
    if (!f) return setFile(null);
    if (!DOC_TYPES.includes(f.type)) return setError('Prilog mora biti PDF ili slika (JPEG, PNG, WEBP, HEIC).');
    if (f.size > MAX_DOC_BYTES) return setError('Prilog je veći od 5 MB.');
    setFile(f);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!teamId && teamName.trim().length < 2) return setError('Upiši naziv ekipe ili odaberi postojeću.');
    setBusy(true); setError('');
    try {
      const a = await post<TeamApplication>('/applications', {
        leagueId: league.id,
        teamId: teamId || null,
        teamName: teamId ? undefined : teamName.trim(),
        contactPhone: phone || null,
        note: note || null,
        roster: filled.map((r) => ({
          name: r.name.trim(), position: r.position, starter: r.starter,
          shirtNumber: r.shirtNumber === '' ? null : Number(r.shirtNumber),
        })),
      });
      if (file) await upload(`/applications/${a.id}/document`, file);
      // Prijavitelj je od sada kapetan – osvježi prijavljenog korisnika da se ovlasti odmah vide.
      await get<User>('/auth/me').then(setCurrentUser).catch(() => undefined);
      onDone();
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <Modal title={`Prijava ekipe – ${league.name}`} onClose={onClose} wide>
      <form className="stack" onSubmit={submit}>
        <p className="muted small">
          Format natjecanja je <strong>{fmt}</strong> ({league.outfield_players} u polju{league.has_goalkeeper ? ' + vratar' : ', bez vratara'}).
          Nakon prijave vodiš ekipu kao kapetan i možeš mijenjati sastav i formaciju; organizator prijavu još treba prihvatiti.
        </p>

        {mine.length > 0 && (
          <label>Ekipa
            <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
              <option value="">— nova ekipa —</option>
              {mine.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        )}
        {!teamId && (
          <label>Naziv nove ekipe
            <input value={teamName} onChange={(e) => setTeamName(e.target.value)} minLength={2} maxLength={80} placeholder="npr. Ulični Lavovi" />
          </label>
        )}
        <div className="form-grid">
          <label>Kontakt telefon<input value={phone} maxLength={40} onChange={(e) => setPhone(e.target.value)} placeholder="091…" /></label>
        </div>
        <label>Poruka organizatoru
          <textarea value={note} maxLength={500} rows={2} onChange={(e) => setNote(e.target.value)} placeholder="npr. kotizacija plaćena 3. 5." />
        </label>

        {league.fee_enabled && (
          <div className="card flat stack" style={{ padding: '.75rem' }}>
            <div className="small">
              <Icon name="coins" size={14} /> Kotizacija je <strong>{fmtMoney(Number(league.fee_amount ?? 0), league.fee_currency)}</strong> po ekipi
              {league.fee_note ? ` (${league.fee_note})` : ''}.
            </div>
            <label>Potvrda uplate (PDF ili slika, do 5 MB)
              <input type="file" accept=".pdf,image/*" onChange={(e) => pickFile(e.target.files?.[0] ?? null)} />
            </label>
            {file && <div className="small muted">Priloženo: {file.name}</div>}
            <p className="small muted">Potvrdu možeš priložiti i poslije, dok organizator ne odluči o prijavi.</p>
          </div>
        )}

        <div>
          <div className="row between">
            <strong className="small muted">Sastav ({filled.length} igrača, {starters} u prvoj postavi)</strong>
            <button type="button" className="sm" onClick={() => setRows([...rows, newRow()])}>+ Dodaj igrača</button>
          </div>
          <div className="table-wrap"><table className="roster-table">
            <thead><tr><th className="col-name">Ime i prezime</th><th className="col-pos">Pozicija</th><th className="num col-nr">Br. dresa</th><th>Prva postava</th><th></th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="col-name"><input value={r.name} maxLength={80} aria-label={`Ime igrača ${i + 1}`} placeholder="Ime i prezime"
                    onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} /></td>
                  <td className="col-pos"><select value={r.position} aria-label={`Pozicija igrača ${i + 1}`}
                    onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, position: e.target.value as Position } : x))}>
                    {POSITIONS.map((p) => <option key={p} value={p}>{POSITION_LABEL[p]}</option>)}
                  </select></td>
                  <td className="num col-nr"><input type="number" min={1} max={99} value={r.shirtNumber} aria-label={`Broj igrača ${i + 1}`}
                    onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, shirtNumber: e.target.value } : x))} /></td>
                  <td><label className="check"><input type="checkbox" checked={r.starter} aria-label={`Prva postava – igrač ${i + 1}`}
                    onChange={(e) => setRows(rows.map((x, j) => j === i ? { ...x, starter: e.target.checked } : x))} /></label></td>
                  <td>{rows.length > 1 && <button type="button" className="sm" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={`Ukloni redak ${i + 1}`}><Icon name="trash" size={14} /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <p className="small muted">Sastav možeš dopuniti i kasnije na stranici ekipe. Pozicije određuju formaciju (npr. {league.outfield_players === 5 ? '2-1-2' : '4-3-3'}).</p>
        </div>

        <ErrorBox msg={error} />
        <div className="row">
          <button className="primary" disabled={busy}>{busy ? 'Šaljem…' : 'Pošalji prijavu'}</button>
          <button type="button" onClick={onClose}>Odustani</button>
        </div>
      </form>
    </Modal>
  );
}
