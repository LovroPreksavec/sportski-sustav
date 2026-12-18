import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export interface Palette {
  bg: string; surface: string; surface2: string; text: string; muted: string; border: string;
  accent: string; accentText: string; accentSoft: string; danger: string; ok: string; warn: string; dark: boolean;
}
// Iste teme kao na webu.
export const THEMES: Record<string, { name: string; p: Palette }> = {
  svjetla: { name: 'Svijetla', p: { bg: '#f4f6fb', surface: '#ffffff', surface2: '#eef2f9', text: '#0f172a', muted: '#5b6678', border: '#dde3ee', accent: '#2563eb', accentText: '#ffffff', accentSoft: '#dbe7ff', danger: '#dc2626', ok: '#16a34a', warn: '#d97706', dark: false } },
  tamna: { name: 'Tamna', p: { bg: '#0b1220', surface: '#131c2e', surface2: '#1b2640', text: '#e8edf7', muted: '#94a3b8', border: '#26324d', accent: '#60a5fa', accentText: '#0b1220', accentSoft: '#1e3a5f', danger: '#f87171', ok: '#4ade80', warn: '#fbbf24', dark: true } },
  ocean: { name: 'Ocean', p: { bg: '#e8f4fb', surface: '#ffffff', surface2: '#d8edf8', text: '#07263b', muted: '#4a6a80', border: '#bcdcee', accent: '#0284c7', accentText: '#ffffff', accentSoft: '#bfe6f8', danger: '#dc2626', ok: '#0d9488', warn: '#d97706', dark: false } },
  suma: { name: 'Šuma', p: { bg: '#eef7f1', surface: '#ffffff', surface2: '#ddefe3', text: '#0f2a1c', muted: '#52705e', border: '#c3dccb', accent: '#059669', accentText: '#ffffff', accentSoft: '#c6ecd8', danger: '#dc2626', ok: '#15803d', warn: '#b45309', dark: false } },
  zalazak: { name: 'Zalazak', p: { bg: '#fff6ee', surface: '#ffffff', surface2: '#ffe8d4', text: '#34190a', muted: '#85604a', border: '#f4d3b6', accent: '#ea580c', accentText: '#ffffff', accentSoft: '#ffd9bd', danger: '#be123c', ok: '#15803d', warn: '#b45309', dark: false } },
};

const Ctx = createContext<{ id: string; p: Palette; setTheme: (id: string) => void }>({ id: 'svjetla', p: THEMES.svjetla.p, setTheme: () => {} });
export const useTheme = () => useContext(Ctx);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [id, setId] = useState('svjetla');
  useEffect(() => { AsyncStorage.getItem('theme').then((t) => t && THEMES[t] && setId(t)); }, []);
  const setTheme = (t: string) => { setId(t); AsyncStorage.setItem('theme', t); };
  return <Ctx.Provider value={{ id, p: THEMES[id].p, setTheme }}>{children}</Ctx.Provider>;
}
