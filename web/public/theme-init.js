// Primijeni spremljeni izgled prije prvog crtanja (bez bljeska pogrešne teme). Vidi theme.tsx i prefs.ts.
try {
  const root = document.documentElement;
  const read = (key) => { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } };
  const prefs = read('prefs');
  root.dataset.theme = prefs.autoDark === true && matchMedia('(prefers-color-scheme: dark)').matches
    ? 'tamna' : localStorage.getItem('theme') || 'svjetla';
  for (const k of ['textSize', 'density', 'corners', 'font', 'width', 'motion']) if (prefs[k]) root.dataset[k] = prefs[k];
  const { vars } = read('theme-colors');
  for (const k in vars) root.style.setProperty(k, vars[k]);
} catch {}
