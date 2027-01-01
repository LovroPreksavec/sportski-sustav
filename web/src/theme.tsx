import { createContext, useContext, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { usePrefs } from './prefs';

export const THEMES = [
  { id: 'svjetla', name: 'Svijetla', swatch: ['#ffffff', '#2563eb'] },
  { id: 'tamna', name: 'Tamna', swatch: ['#0f172a', '#60a5fa'] },
  { id: 'ocean', name: 'Ocean', swatch: ['#e0f2fe', '#0284c7'] },
  { id: 'suma', name: 'Šuma', swatch: ['#ecfdf5', '#059669'] },
  { id: 'zalazak', name: 'Zalazak', swatch: ['#fff7ed', '#ea580c'] },
] as const;
export type ThemeId = (typeof THEMES)[number]['id'];

/** Vlastite boje korisnika (#rrggbb). Tema i dalje određuje pozadinu i tekst. */
export interface Colors { primary: string; secondary: string }
/** Sporedna boja svih ugrađenih tema (ista kao --accent-2 u styles.css). */
const DEFAULT_SECONDARY = '#fbbf24';
export const themeColors = (id: ThemeId): Colors =>
  ({ primary: THEMES.find((t) => t.id === id)!.swatch[1], secondary: DEFAULT_SECONDARY });

const STORE = 'theme-colors';   // { primary, secondary, vars }; vars čita public/theme-init.js
const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

/** Minifikator CSS-a skraćuje #ffffff u #fff. */
const toHex = (v: string) => (/^#[0-9a-f]{3}$/i.test(v) ? `#${[...v.slice(1)].map((c) => c + c).join('')}` : isHex(v) ? v : '#ffffff');
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** Mješavina: `t` = 0 daje a, 1 daje b. */
const mix = (a: string, b: string, t: number) => {
  const y = rgb(b);
  return `#${rgb(a).map((x, i) => Math.round(x + (y[i] - x) * t).toString(16).padStart(2, '0')).join('')}`;
};
const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** Omjer kontrasta prema WCAG-u (1–21). */
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
/** Boja pomaknuta prema boji teksta tek toliko da se može čitati na svim podlogama (4,5:1). */
const readable = (color: string, text: string, on: string[]) => {
  for (let t = 0; t < 1; t += 0.05) {
    const c = mix(color, text, t);
    if (on.every((bg) => contrast(c, bg) >= 4.5)) return c;
  }
  return text;
};

function colorVars({ primary, secondary }: Colors, surface: string, bg: string, text: string): Record<string, string> {
  const soft = mix(surface, primary, 0.18);
  return {
    '--accent': primary,
    '--accent-contrast': contrast(primary, '#ffffff') >= contrast(primary, '#0b1220') ? '#ffffff' : '#0b1220',
    '--accent-soft': soft,
    '--accent-text': readable(primary, text, [surface, bg, soft]),
    '--accent-2': secondary,
    '--accent-2-text': readable(secondary, text, [surface, bg]),
  };
}
const VARS = ['--accent', '--accent-contrast', '--accent-soft', '--accent-text', '--accent-2', '--accent-2-text'];

function savedColors(): Colors | null {
  try {
    const c = JSON.parse(localStorage.getItem(STORE) ?? 'null');
    return isHex(c?.primary) && isHex(c?.secondary) ? { primary: c.primary, secondary: c.secondary } : null;
  } catch { return null; }
}

interface ThemeState {
  /** Odabrana tema; `active` je ona koja se prikazuje (uz "prati uređaj" noću Tamna). */
  theme: ThemeId; active: ThemeId; setTheme: (t: ThemeId) => void;
  /** null = boje odabrane teme. */
  colors: Colors | null; setColors: (c: Colors | null) => void;
}
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const onDark = (l: () => void) => { darkQuery.addEventListener('change', l); return () => darkQuery.removeEventListener('change', l); };

const Ctx = createContext<ThemeState>({ theme: 'svjetla', active: 'svjetla', setTheme: () => {}, colors: null, setColors: () => {} });
export const useTheme = () => useContext(Ctx);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<ThemeId>(() => {
    const saved = localStorage.getItem('theme');
    return THEMES.some((t) => t.id === saved) ? (saved as ThemeId) : 'svjetla';
  });
  const systemDark = useSyncExternalStore(onDark, () => darkQuery.matches);
  const active = usePrefs().autoDark && systemDark ? 'tamna' : theme;
  const [colors, setColors] = useState<Colors | null>(savedColors);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = active;
    localStorage.setItem('theme', theme);
    VARS.forEach((v) => root.style.removeProperty(v));
    if (colors) {
      const css = getComputedStyle(root);
      const base = (v: string) => css.getPropertyValue(v).trim();
      const vars = colorVars(colors, toHex(base('--surface')), toHex(base('--bg')), toHex(base('--text')));
      Object.entries(vars).forEach(([k, v]) => root.style.setProperty(k, v));
      localStorage.setItem(STORE, JSON.stringify({ ...colors, vars }));
    } else localStorage.removeItem(STORE);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', (colors ?? themeColors(active)).primary);
  }, [theme, active, colors]);
  return <Ctx.Provider value={{ theme, active, setTheme, colors, setColors }}>{children}</Ctx.Provider>;
}
