import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export const THEMES = [
  { id: 'svjetla', name: 'Svijetla', swatch: ['#ffffff', '#2563eb'] },
  { id: 'tamna', name: 'Tamna', swatch: ['#0f172a', '#60a5fa'] },
  { id: 'ocean', name: 'Ocean', swatch: ['#e0f2fe', '#0284c7'] },
  { id: 'suma', name: 'Šuma', swatch: ['#ecfdf5', '#059669'] },
  { id: 'zalazak', name: 'Zalazak', swatch: ['#fff7ed', '#ea580c'] },
] as const;
export type ThemeId = (typeof THEMES)[number]['id'];

const Ctx = createContext<{ theme: ThemeId; setTheme: (t: ThemeId) => void }>({ theme: 'svjetla', setTheme: () => {} });
export const useTheme = () => useContext(Ctx);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<ThemeId>(() => {
    const saved = localStorage.getItem('theme');
    return THEMES.some((t) => t.id === saved) ? (saved as ThemeId) : 'svjetla';
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('theme', theme);
  }, [theme]);
  return <Ctx.Provider value={{ theme, setTheme }}>{children}</Ctx.Provider>;
}
