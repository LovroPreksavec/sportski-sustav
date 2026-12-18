// Primijeni spremljenu temu prije prvog crtanja (bez bljeska pogrešne teme).
try { document.documentElement.dataset.theme = localStorage.getItem('theme') || 'svjetla'; } catch {}
