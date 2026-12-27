import { randomBytes, randomInt } from 'node:crypto';

/**
 * Captcha za registraciju – bez vanjskog servisa i bez ovisnosti.
 *
 * Slika je SVG u kojem nema ni jednog <text> elementa: svaki znak je nacrtan kao niz poteza
 * (vlastiti "font" od izlomljenih linija), svaka točka je nasumično pomaknuta, znak zakrenut i
 * izobličen, a kroz sliku idu linije iste debljine kao slova. Elementi su ispremiješani, pa ni
 * redoslijed u dokumentu ne odaje redoslijed znakova – bot mora sliku zaista "pročitati".
 *
 * Isti SVG radi na webu (<img>) i na mobitelu (react-native-svg), a vanjski servisi poput
 * reCAPTCHA/Turnstile traže stalnu domenu (testni tunel je mijenja pri svakom pokretanju).
 *
 * Odgovor se čuva samo na poslužitelju (u memoriji procesa), vrijedi 10 minuta i može se
 * provjeriti točno jednom – kriv pokušaj troši captchu, pa je nema smisla pogađati.
 */

type Pt = [number, number];
/** Znak u mreži 6 × 10 (x desno, y dolje), kao popis poteza. */
const GLYPHS: Record<string, Pt[][]> = {
  A: [[[0, 10], [3, 0], [6, 10]], [[1.2, 6], [4.8, 6]]],
  C: [[[6, 1.5], [4.5, 0], [1.5, 0], [0, 2], [0, 8], [1.5, 10], [4.5, 10], [6, 8.5]]],
  E: [[[6, 0], [0, 0], [0, 10], [6, 10]], [[0, 5], [4.5, 5]]],
  F: [[[6, 0], [0, 0], [0, 10]], [[0, 5], [4.5, 5]]],
  H: [[[0, 0], [0, 10]], [[6, 0], [6, 10]], [[0, 5], [6, 5]]],
  K: [[[0, 0], [0, 10]], [[6, 0], [0, 6]], [[2, 4.5], [6, 10]]],
  L: [[[0, 0], [0, 10], [6, 10]]],
  M: [[[0, 10], [0, 0], [3, 6], [6, 0], [6, 10]]],
  N: [[[0, 10], [0, 0], [6, 10], [6, 0]]],
  P: [[[0, 10], [0, 0], [5, 0], [6, 1.5], [6, 3.5], [5, 5], [0, 5]]],
  R: [[[0, 10], [0, 0], [5, 0], [6, 1.5], [6, 3.5], [5, 5], [0, 5]], [[3, 5], [6, 10]]],
  T: [[[0, 0], [6, 0]], [[3, 0], [3, 10]]],
  U: [[[0, 0], [0, 8], [1.5, 10], [4.5, 10], [6, 8], [6, 0]]],
  V: [[[0, 0], [3, 10], [6, 0]]],
  W: [[[0, 0], [1.5, 10], [3, 4], [4.5, 10], [6, 0]]],
  X: [[[0, 0], [6, 10]], [[6, 0], [0, 10]]],
  Y: [[[0, 0], [3, 5], [6, 0]], [[3, 5], [3, 10]]],
  Z: [[[0, 0], [6, 0], [0, 10], [6, 10]]],
  2: [[[0, 1.5], [1.5, 0], [4.5, 0], [6, 1.5], [6, 3.5], [0, 10], [6, 10]]],
  3: [[[0, 1], [1.5, 0], [4.5, 0], [6, 1.5], [6, 3.5], [4.5, 5], [2, 5]], [[4.5, 5], [6, 6.5], [6, 8.5], [4.5, 10], [1.5, 10], [0, 9]]],
  4: [[[4.5, 10], [4.5, 0], [0, 7], [6, 7]]],
  7: [[[0, 0], [6, 0], [2, 10]]],
};
/** Bez znakova koji se lako zamijene (0/O, 1/I, 5/S, 8/B, 6/G…). */
const CHARSET = Object.keys(GLYPHS).join('');

export const CAPTCHA_LENGTH = 5;
const TTL_MS = 10 * 60_000;
/** Gornja granica zapamćenih captcha, da ih napadač ne može gomilati u memoriji. */
const MAX_PENDING = 10_000;
const W = 200, H = 70;
const COLORS = ['#1f3a93', '#8e1b3a', '#1d6b42', '#6a2c91', '#9a4a00', '#0e5a75', '#333333'];

const rnd = (min: number, max: number) => min + (randomInt(0, 1_000_001) / 1_000_000) * (max - min);
const pick = <T>(a: readonly T[]) => a[randomInt(0, a.length)];
const n = (v: number) => v.toFixed(1);

function shuffle<T>(a: T[]) {
  for (let i = a.length - 1; i > 0; i--) { const j = randomInt(0, i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

type Stroke = { d: string; color: string; width: number };
const mkStroke = (d: string, color: string, width: number): Stroke => ({ d, color, width });

/** Potezi jednog znaka, izobličeni i postavljeni na svoje mjesto u slici. Cijeli znak je jedne boje, da ga čovjek lako izdvoji. */
function drawGlyph(ch: string, slot: number, color: string): Stroke[] {
  const scale = rnd(4, 4.6);
  const width = rnd(3, 3.6);
  const angle = rnd(-0.3, 0.3);              // do ±17°
  const skew = rnd(-0.25, 0.25);
  const cx = 22 + slot * 38 + rnd(-3, 3), cy = H / 2 + rnd(-4, 4);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return GLYPHS[ch].map((stroke) => {
    const pts = stroke.map(([x, y]) => {
      const gx = (x - 3 + rnd(-0.35, 0.35) + skew * (y - 5)) * scale;
      const gy = (y - 5 + rnd(-0.35, 0.35)) * scale;
      return [cx + gx * cos - gy * sin, cy + gx * sin + gy * cos] as Pt;
    });
    return mkStroke(`M${pts.map(([x, y]) => `${n(x)} ${n(y)}`).join(' L')}`, color, width);
  });
}

/** Krivulja kroz cijelu sliku – iz iste palete i slične debljine kao slova, pa se ne da odvojiti po stilu. */
function noiseCurve(): Stroke {
  const y0 = rnd(5, H - 5), y1 = rnd(5, H - 5);
  return mkStroke(`M${n(rnd(-5, 20))} ${n(y0)} C${n(rnd(40, 90))} ${n(rnd(-20, H + 20))} ${n(rnd(110, 160))} ${n(rnd(-20, H + 20))} ${n(rnd(180, W + 5))} ${n(y1)}`, pick(COLORS), rnd(2, 3));
}

/** Kratka crtica izgledom kao dio slova. */
function noiseDash(): Stroke {
  const x = rnd(5, W - 5), y = rnd(5, H - 5), a = rnd(0, Math.PI), len = rnd(6, 12);
  return mkStroke(`M${n(x)} ${n(y)} L${n(x + Math.cos(a) * len)} ${n(y + Math.sin(a) * len)}`, pick(COLORS), rnd(2.4, 3.2));
}

export function renderCaptcha(text: string): string {
  // Susjedni znakovi nikad nisu iste boje.
  const colors: string[] = [];
  for (let i = 0; i < text.length; i++) colors.push(pick(COLORS.filter((c) => c !== colors[i - 1])));
  const paths = [
    ...[...text].flatMap((ch, i) => drawGlyph(ch, i, colors[i])),
    ...Array.from({ length: 2 }, noiseCurve),
    ...Array.from({ length: randomInt(3, 5) }, noiseDash),
  ];
  const body = shuffle(paths).map((p) =>
    `<path d="${p.d}" fill="none" stroke="${p.color}" stroke-width="${n(p.width)}" stroke-linecap="round" stroke-linejoin="round"/>`);
  const dots = Array.from({ length: 25 }, () =>
    `<circle cx="${n(rnd(0, W))}" cy="${n(rnd(0, H))}" r="${n(rnd(0.8, 2))}" fill="${pick(COLORS)}" opacity="0.5"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`
    + `<rect width="${W}" height="${H}" rx="8" fill="#f4f1ea"/>${shuffle([...dots, ...body]).join('')}</svg>`;
}

const pending = new Map<string, { answer: string; expires: number }>();

function prune(now: number) {
  for (const [id, c] of pending) if (c.expires <= now) pending.delete(id);
  // Map čuva redoslijed umetanja: ako je i dalje puno, najstarije prve otpadaju.
  while (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value!);
}

/** Nova captcha: id ide klijentu uz sliku, odgovor ostaje na poslužitelju. */
export function createCaptcha() {
  const now = Date.now();
  prune(now);
  const answer = Array.from({ length: CAPTCHA_LENGTH }, () => pick([...CHARSET])).join('');
  const id = randomBytes(18).toString('base64url');
  pending.set(id, { answer, expires: now + TTL_MS });
  return { id, svg: renderCaptcha(answer), expiresInSec: TTL_MS / 1000 };
}

/** Jednokratna provjera: captcha se troši i kad je odgovor kriv. Velika/mala slova i razmaci ne smetaju. */
export function verifyCaptcha(id: string, answer: string): boolean {
  const c = pending.get(id);
  if (!c) return false;
  pending.delete(id);
  return c.expires > Date.now() && answer.replace(/\s+/g, '').toUpperCase() === c.answer;
}

/** Samo za testove: odgovor bez trošenja captche. */
export const peekCaptchaAnswer = (id: string) => pending.get(id)?.answer;
