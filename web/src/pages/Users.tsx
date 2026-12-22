import { useState } from 'react';
import { get, patch, type Role } from '../api';
import { useAuth } from '../auth';
import { ErrorBox, Loading } from '../components/ui';
import { fmtDateTime, ROLE_LABEL, useLoad } from '../util';

interface Row { id: string; email: string; name: string; role: Role; created_at: string }

export default function Users() {
  const { user } = useAuth();
  const users = useLoad(() => get<Row[]>('/users'), []);
  const [error, setError] = useState('');
  async function setRole(u: Row, role: Role) {
    setError('');
    try { await patch(`/users/${u.id}/role`, { role }); users.reload(); } catch (e) { setError((e as Error).message); }
  }
  if (users.loading) return <Loading />;
  return (
    <div className="stack">
      <h1>Korisnici i uloge</h1>
      <p className="muted">Novi računi dobivaju ulogu <strong>Korisnik</strong>: prate lige, raspored, tablice i rezultate, ali ne rezerviraju termine.
        Kapetan rezervira termine za svoju ekipu. Sudac unosi rezultate dodijeljenih utakmica. Organizator upravlja svime.</p>
      <ErrorBox msg={error || users.error} />
      <div className="card table-wrap"><table>
        <thead><tr><th>Ime</th><th>Email</th><th>Registriran</th><th>Uloga</th></tr></thead>
        <tbody>{users.data?.map((u) => (
          <tr key={u.id}>
            <td><strong>{u.name}</strong></td><td className="muted">{u.email}</td><td className="muted">{fmtDateTime(u.created_at)}</td>
            <td><select value={u.role} disabled={u.id === user?.id} onChange={(e) => setRole(u, e.target.value as Role)}>
              {Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
          </tr>))}</tbody>
      </table></div>
    </div>
  );
}
