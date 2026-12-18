import { THEMES, useTheme } from '../theme';
import { useAuth } from '../auth';
import { ROLE_LABEL } from '../util';

export default function Settings() {
  const { theme, setTheme } = useTheme();
  const { user, logout } = useAuth();
  return (
    <div className="stack">
      <h1>Postavke i izgled</h1>
      <div className="card">
        <h2>Tema</h2>
        <p className="muted">Odabir se pamti na ovom uređaju.</p>
        <div className="theme-grid">
          {THEMES.map((t) => (
            <button key={t.id} className="theme-opt" aria-pressed={theme === t.id} onClick={() => setTheme(t.id)}>
              <span className="swatch"><i style={{ background: t.swatch[0] }} /><i style={{ background: t.swatch[1] }} /></span>
              <strong>{t.name}</strong>
            </button>
          ))}
        </div>
      </div>
      <div className="card">
        <h2>Račun</h2>
        <p>{user?.name} · {user?.email}<br /><span className="badge">{user && ROLE_LABEL[user.role]}</span></p>
        <button onClick={logout}>Odjava</button>
      </div>
    </div>
  );
}
