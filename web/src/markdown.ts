/**
 * Ograničeni Markdown za stranicu turnira. Ista datoteka postoji i u mobilnoj aplikaciji
 * (mobile/src/markdown.ts): mijenjaju se zajedno.
 *
 * Parser vraća stablo, a ne HTML, pa ga web i mobitel crtaju vlastitim komponentama i ni
 * zlonamjeran opis ne može podmetnuti skriptu. Podržano:
 *
 *   # Naslov, ## Podnaslov, ### Manji naslov
 *   **podebljano**, *nakošeno* ili _nakošeno_
 *   [tekst poveznice](https://…), a i gola adresa https://… postaje poveznica
 *   - stavka popisa, 1. numerirana stavka
 *   > istaknuta napomena
 *   ---  (crta)
 *   ![opis slike](/api/images/…)  u vlastitom retku; više slika zaredom = galerija
 */

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'b'; c: Inline[] }
  | { t: 'i'; c: Inline[] }
  | { t: 'link'; href: string; c: Inline[] }
  | { t: 'br' };

export type Block =
  | { t: 'h'; level: 1 | 2 | 3; c: Inline[] }
  | { t: 'p'; c: Inline[] }
  | { t: 'ul'; items: Inline[][] }
  | { t: 'ol'; items: Inline[][] }
  | { t: 'quote'; c: Inline[] }
  | { t: 'hr' }
  | { t: 'images'; items: { src: string; alt: string }[] };

/** Poveznica smije voditi samo na web, mail, telefon ili stranicu unutar aplikacije. */
export function safeHref(url: string): string | null {
  const u = url.trim();
  if (/^https?:\/\/[^\s]+$/i.test(u) || /^mailto:[^\s]+$/i.test(u) || /^tel:[+\d\s()-]+$/i.test(u)) return u;
  if (/^\/(?!\/)[^\s]*$/.test(u)) return u;
  return null;
}

/** Slike samo s vlastitog poslužitelja (učitane uz turnir): tuđe adrese mogu pratiti posjetitelje. */
export const IMAGE_PATH = /^\/api\/images\/[0-9a-f-]{36}$/i;

const INLINE = new RegExp([
  /\*\*(.+?)\*\*/.source,                         // 1 podebljano
  /\[([^\]]+)\]\(([^)\s]+)\)/.source,              // 2, 3 poveznica
  /(?<![\w*])\*(?!\s)([^*]+?)\*(?![\w*])/.source,  // 4 nakošeno *x*
  /(?<!\w)_(?!\s)([^_]+?)_(?!\w)/.source,          // 5 nakošeno _x_
  /(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"])/.source, // 6 gola adresa
].map((s) => `(?:${s})`).join('|'), 'g');

export function parseInline(text: string, inLink = false): Inline[] {
  const out: Inline[] = [];
  const pushText = (v: string) => {
    if (!v) return;
    const last = out[out.length - 1];
    if (last?.t === 'text') last.v += v; else out.push({ t: 'text', v });
  };
  let at = 0;
  for (const m of text.matchAll(INLINE)) {
    const i = m.index ?? 0;
    pushText(text.slice(at, i));
    at = i + m[0].length;
    if (m[1] !== undefined) out.push({ t: 'b', c: parseInline(m[1], inLink) });
    else if (m[2] !== undefined) {
      const href = safeHref(m[3]);
      if (href && !inLink) out.push({ t: 'link', href, c: parseInline(m[2], true) });
      else pushText(m[2]);
    } else if (m[4] !== undefined) out.push({ t: 'i', c: parseInline(m[4], inLink) });
    else if (m[5] !== undefined) out.push({ t: 'i', c: parseInline(m[5], inLink) });
    else if (m[6] !== undefined) {
      if (inLink) pushText(m[6]); else out.push({ t: 'link', href: m[6], c: [{ t: 'text', v: m[6] }] });
    }
  }
  pushText(text.slice(at));
  return out;
}

/** Redak koji sadrži samo slike: ![opis](adresa) ![opis](adresa) … */
const IMAGE_LINE = /^(?:!\[[^\]]*\]\([^)\s]+\)\s*)+$/;
const IMAGE = /!\[([^\]]*)\]\(([^)\s]+)\)/g;

/** Dijelovi teksta odvojeni retkom, spojeni prijelomom retka. */
function joinLines(lines: string[]): Inline[] {
  const out: Inline[] = [];
  lines.forEach((l, i) => { if (i) out.push({ t: 'br' }); out.push(...parseInline(l)); });
  return out;
}

export function parseMarkdown(src: string): Block[] {
  const blocks: Block[] = [];
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  let para: string[] = [];
  let quote: string[] = [];
  let list: { t: 'ul' | 'ol'; items: Inline[][] } | null = null;

  const flush = () => {
    if (para.length) blocks.push({ t: 'p', c: joinLines(para) });
    if (quote.length) blocks.push({ t: 'quote', c: joinLines(quote) });
    if (list) blocks.push(list);
    para = []; quote = []; list = null;
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const trimmed = line.trim();
    let m: RegExpMatchArray | null;
    if (!trimmed) { flush(); continue; }
    if ((m = /^(#{1,3})\s+(.+)$/.exec(trimmed))) {
      flush();
      blocks.push({ t: 'h', level: m[1].length as 1 | 2 | 3, c: parseInline(m[2].replace(/\s+#+$/, '')) });
      continue;
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) { flush(); blocks.push({ t: 'hr' }); continue; }
    if (IMAGE_LINE.test(trimmed)) {
      flush();
      const items = [...trimmed.matchAll(IMAGE)].map((x) => ({ alt: x[1], src: x[2] }));
      const ok = items.filter((x) => IMAGE_PATH.test(x.src));
      const prev = blocks[blocks.length - 1];
      if (ok.length) {
        if (prev?.t === 'images') prev.items.push(...ok); else blocks.push({ t: 'images', items: ok });
      }
      // Slika s tuđe adrese ostaje poveznica na nju.
      for (const x of items.filter((y) => !IMAGE_PATH.test(y.src))) {
        const href = safeHref(x.src);
        if (href) blocks.push({ t: 'p', c: [{ t: 'link', href, c: [{ t: 'text', v: x.alt || href }] }] });
      }
      continue;
    }
    if ((m = /^[-*•]\s+(.+)$/.exec(trimmed)) || (m = /^(\d{1,3})[.)]\s+(.+)$/.exec(trimmed))) {
      const t = /^\d/.test(trimmed) ? 'ol' : 'ul';
      const text = m[m.length - 1];
      if (para.length || quote.length || (list && list.t !== t)) flush();
      if (!list) list = { t, items: [] };
      list.items.push(parseInline(text));
      continue;
    }
    if ((m = /^>\s?(.*)$/.exec(trimmed))) {
      if (para.length || list) flush();
      quote.push(m[1]);
      continue;
    }
    if (quote.length || list) flush();
    para.push(trimmed);
  }
  flush();
  return blocks;
}
