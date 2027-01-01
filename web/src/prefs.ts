import { useSyncExternalStore } from 'react';

/**
 * Postavke izgleda i rada aplikacije. Pamte se na uređaju (kao i tema), a zadane vrijednosti
 * ostavljaju aplikaciju kakva je bila. Nova postavka = unos u DEFAULTS (i CHOICES, ako se bira s popisa).
 */
const DEFAULTS = {
  // Izgled
  autoDark: false,
  textSize: 'normal', density: 'normal', corners: 'normal', font: 'system', width: 'normal', motion: 'normal',
  // Rad aplikacije
  startPage: '/', leagueTab: '', dataSaver: false, maps: 'both',
  dashStats: true, dashApplications: true, dashMatches: true, dashMatchCount: 8,
  rememberVenue: false, bookingMinutes: 60, calFrom: 7, calTo: 23,
  gameSport: 'nogomet', gamePlayers: 4, gameMinutes: 90, gameRadius: 10, availableHours: 3,
  // Obavijesti
  toasts: true, toastSeconds: 8, toastPosition: 'top-right', toastSound: false, titleCount: false,
  toastMatches: true, toastGames: true, toastApplications: true, toastOther: true,
};
export type Prefs = typeof DEFAULTS;
type KeysOf<T> = { [K in keyof Prefs]: Prefs[K] extends T ? K : never }[keyof Prefs];
export type ToggleKey = KeysOf<boolean>;
/** gameSport je slobodan tekst, a startPage ovisi o ulozi (popis je u nav.ts). */
export type ChoiceKey = Exclude<KeysOf<string | number>, 'gameSport' | 'startPage'>;

const hours = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => [from + i, `${from + i}:00`] as const);
const minutes = (...xs: number[]) => xs.map((m) => [m, `${m} min`] as const);

export const CHOICES: { [K in ChoiceKey]: readonly (readonly [Prefs[K], string])[] } = {
  textSize: [['small', 'Manji'], ['normal', 'Uobičajen'], ['large', 'Veći'], ['xlarge', 'Najveći']],
  density: [['normal', 'Prostrano'], ['compact', 'Zbijeno']],
  corners: [['sharp', 'Oštri'], ['normal', 'Zaobljeni'], ['round', 'Jako zaobljeni']],
  font: [['system', 'Kao na uređaju'], ['readable', 'Široka slova (Verdana)'], ['serif', 'Knjiški (serifni)']],
  width: [['normal', 'Uobičajena'], ['full', 'Cijeli zaslon']],
  motion: [['normal', 'Uključene'], ['reduced', 'Isključene']],
  leagueTab: [['', 'Prva kartica'], ['tablica', 'Tablica'], ['utakmice', 'Utakmice'], ['strijelci', 'Strijelci']],
  maps: [['both', 'Ponudi obje'], ['google', 'Google Maps'], ['apple', 'Apple Karte']],
  dashMatchCount: [[5, '5'], [8, '8'], [15, '15'], [30, '30']],
  bookingMinutes: minutes(30, 45, 60, 90, 120, 180),
  calFrom: hours(0, 12),
  calTo: hours(16, 24),
  gamePlayers: Array.from({ length: 30 }, (_, i) => [i + 1, String(i + 1)] as const),
  gameMinutes: minutes(30, 45, 60, 75, 90, 120),
  gameRadius: [[2, '2 km'], [5, '5 km'], [10, '10 km'], [25, '25 km']],
  availableHours: [[1, '1 h'], [2, '2 h'], [3, '3 h'], [6, '6 h'], [12, '12 h']],
  toastSeconds: [[4, '4 sekunde'], [8, '8 sekundi'], [15, '15 sekundi'], [0, 'Dok je ne zatvorim']],
  toastPosition: [['top-right', 'Gore desno'], ['bottom-right', 'Dolje desno'], ['bottom-left', 'Dolje lijevo'], ['top-left', 'Gore lijevo']],
};

const STORE = 'prefs';
/** Ove postavke primjenjuje CSS preko data-atributa na <html>. Isti popis čita public/theme-init.js. */
const LOOK = ['textSize', 'density', 'corners', 'font', 'width', 'motion'] as const;

/** Spremljeno se ne uzima zdravo za gotovo: nepoznata ili zastarjela vrijednost postaje zadana. */
function load(): Prefs {
  const out: Record<string, unknown> = { ...DEFAULTS };
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? '{}') ?? {};
    for (const [k, def] of Object.entries(DEFAULTS)) {
      const v = saved[k];
      const choices: readonly (readonly [unknown, string])[] | undefined = CHOICES[k as ChoiceKey];
      if (typeof v === typeof def && (!choices || choices.some(([c]) => c === v))) out[k] = v;
    }
  } catch { /* neispravan zapis: ostaju zadane */ }
  return out as Prefs;
}

let current = load();
const listeners = new Set<() => void>();
const applyLook = () => LOOK.forEach((k) => { document.documentElement.dataset[k] = current[k]; });
applyLook();

function update(next: Prefs) {
  current = next;
  applyLook();
  listeners.forEach((l) => l());
}
// Promjena u drugoj kartici preglednika vrijedi i ovdje.
window.addEventListener('storage', (e) => { if (e.key === STORE || e.key === null) update(load()); });

export const getPrefs = () => current;
export function setPrefs(patch: Partial<Prefs>) {
  const next = { ...current, ...patch };
  localStorage.setItem(STORE, JSON.stringify(next));
  update(next);
}
export function resetPrefs() {
  localStorage.removeItem(STORE);
  update({ ...DEFAULTS });
}
export const usePrefs = () => useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, getPrefs);
