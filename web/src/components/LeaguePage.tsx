import { useEffect, useRef, useState, type FormEvent } from 'react';
import { del, get, imageSrc, put, uploadImage, type League, type LeagueImage, type LeaguePageData } from '../api';
import { mapLinks } from '../maps';
import { ErrorBox, Modal } from './ui';
import { Icon } from './Icon';
import RichText from './RichText';

const MAX_MD = 20000;

/** Naslovna slika iznad imena turnira. */
export function Cover({ id }: { id: string | null | undefined }) {
  if (!id) return null;
  return <div className="league-cover"><img src={imageSrc(id)} alt="" /></div>;
}

/**
 * Lokacija: poveznice na Google Maps i Apple Karte te ugrađena karta.
 * Karta se učitava tek na klik, da posjet stranici ne šalje ništa Googleu bez potrebe.
 */
export function LocationCard({ name, url }: { name: string; url?: string | null }) {
  const [map, setMap] = useState(false);
  const links = mapLinks(name);
  return (
    <div className="card flat location-card">
      <div className="row between">
        <div className="row" style={{ gap: '.5rem' }}>
          <Icon name="pin" /> <div><div className="small muted">Lokacija</div><strong>{name}</strong></div>
        </div>
        <div className="row" style={{ gap: '.4rem' }}>
          <a className="btn sm" href={url || links.google} target="_blank" rel="noopener noreferrer">Google Maps</a>
          <a className="btn sm" href={links.apple} target="_blank" rel="noopener noreferrer">Apple Karte</a>
          <button className="sm" onClick={() => setMap((m) => !m)} aria-expanded={map}>{map ? 'Sakrij kartu' : 'Prikaži kartu'}</button>
        </div>
      </div>
      {map && <iframe className="map-frame" title={`Karta: ${name}`} src={links.embed} loading="lazy" referrerPolicy="no-referrer-when-downgrade" />}
    </div>
  );
}

/** Sadržaj kartice "O turniru" – isti prikaz služi i kao pretpregled u uređivaču. */
export function AboutView({ page, emptyHint }: { page: LeaguePageData; emptyHint?: string }) {
  const empty = !page.page_md?.trim() && !page.location_name;
  return (
    <div className="stack">
      {page.location_name && <LocationCard name={page.location_name} url={page.location_url} />}
      {page.page_md?.trim() && <div className="card"><RichText source={page.page_md} /></div>}
      {empty && emptyHint && <div className="empty">{emptyHint}</div>}
    </div>
  );
}

export function AboutTab({ league, onChange }: { league: League; onChange: () => void }) {
  const [editing, setEditing] = useState(false);
  const page: LeaguePageData = {
    page_md: league.page_md ?? null, location_name: league.location_name ?? null,
    location_url: league.location_url ?? null, cover_image_id: league.cover_image_id ?? null,
  };
  return (
    <div className="stack">
      {league.can_manage && (
        <div className="row between">
          <span className="small muted">Opis, poveznice, slike i lokacija koje vide svi koji otvore turnir.</span>
          <button className="primary" onClick={() => setEditing(true)}><Icon name="edit" size={16} /> Uredi stranicu</button>
        </div>
      )}
      <AboutView page={page} emptyHint={league.can_manage ? 'Stranica je prazna. Dodaj opis, pravila, poveznice i lokaciju.' : 'Organizator još nije dodao opis.'} />
      {editing && <PageEditor league={league} initial={page} onClose={() => setEditing(false)}
        onSaved={() => { setEditing(false); onChange(); }} />}
    </div>
  );
}

/** Umeće oznaku oko odabranog teksta u polju (ili na mjesto kursora) i vraća novi tekst. */
function wrapSelection(el: HTMLTextAreaElement, before: string, after = '', placeholder = '') {
  const { selectionStart: s, selectionEnd: e, value } = el;
  const sel = value.slice(s, e) || placeholder;
  const next = value.slice(0, s) + before + sel + after + value.slice(e);
  const caret = s + before.length;
  return { next, select: [caret, caret + sel.length] as const };
}

/** Oznaka na početku retka (naslov, popis, napomena). */
function prefixLine(el: HTMLTextAreaElement, prefix: string) {
  const { selectionStart: s, value } = el;
  const start = value.lastIndexOf('\n', s - 1) + 1;
  const next = value.slice(0, start) + prefix + value.slice(start);
  return { next, select: [s + prefix.length, s + prefix.length] as const };
}

/** Blok u vlastitom retku (slika, crta), s praznim retkom prije i poslije. */
function insertBlock(el: HTMLTextAreaElement, text: string) {
  const { selectionStart: s, value } = el;
  const before = value.slice(0, s);
  const pre = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const next = before + pre + text + '\n\n' + value.slice(s).replace(/^\n+/, '');
  const caret = before.length + pre.length + text.length + 2;
  return { next, select: [caret, caret] as const };
}

function PageEditor({ league, initial, onClose, onSaved }: {
  league: League; initial: LeaguePageData; onClose: () => void; onSaved: () => void;
}) {
  const [md, setMd] = useState(initial.page_md ?? '');
  const [locationName, setLocationName] = useState(initial.location_name ?? '');
  const [locationUrl, setLocationUrl] = useState(initial.location_url ?? '');
  const [cover, setCover] = useState<string | null>(initial.cover_image_id);
  const [images, setImages] = useState<LeagueImage[]>([]);
  const [view, setView] = useState<'edit' | 'preview'>('edit');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const uploadFor = useRef<'text' | 'cover'>('text');

  useEffect(() => { get<LeagueImage[]>(`/leagues/${league.id}/images`).then(setImages).catch((e) => setError(e.message)); }, [league.id]);

  function apply(r: { next: string; select: readonly [number, number] }) {
    setMd(r.next);
    requestAnimationFrame(() => { area.current?.focus(); area.current?.setSelectionRange(r.select[0], r.select[1]); });
  }
  const tool = (fn: (el: HTMLTextAreaElement) => { next: string; select: readonly [number, number] }) => () => {
    if (area.current) apply(fn(area.current));
  };
  function addLink() {
    const el = area.current;
    if (!el) return;
    const url = prompt('Adresa poveznice (https://…, mailto: ili tel:)', 'https://');
    if (!url || url === 'https://') return;
    apply(wrapSelection(el, '[', `](${url.trim()})`, 'tekst poveznice'));
  }
  const insertImage = (img: LeagueImage) => { if (area.current) apply(insertBlock(area.current, `![](${img.url})`)); };

  async function onFile(f: File | undefined) {
    if (!f) return;
    setBusy(true); setError('');
    try {
      const img = await uploadImage(`/leagues/${league.id}/images`, f);
      setImages((xs) => [...xs, img]);
      if (uploadFor.current === 'cover') setCover(img.id); else insertImage(img);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); if (file.current) file.current.value = ''; }
  }
  const pick = (target: 'text' | 'cover') => { uploadFor.current = target; file.current?.click(); };

  async function removeImage(img: LeagueImage) {
    const used = md.includes(img.url);
    if (!confirm(used ? 'Slika se koristi u opisu. Obrisati je ipak? Na stranici će nestati.' : 'Obrisati sliku?')) return;
    try {
      await del(`/leagues/${league.id}/images/${img.id}`);
      setImages((xs) => xs.filter((x) => x.id !== img.id));
      if (cover === img.id) setCover(null);
    } catch (e) { setError((e as Error).message); }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await put(`/leagues/${league.id}/page`, { pageMd: md, locationName, locationUrl, coverImageId: cover });
      onSaved();
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }

  const draft: LeaguePageData = { page_md: md, location_name: locationName.trim() || null, location_url: locationUrl.trim() || null, cover_image_id: cover };

  return (
    <Modal title="Stranica turnira" onClose={onClose} wide>
      <form className="stack" onSubmit={save}>
        <div className="tabs editor-switch" role="tablist">
          <button type="button" role="tab" aria-selected={view === 'edit'} onClick={() => setView('edit')}>Uredi</button>
          <button type="button" role="tab" aria-selected={view === 'preview'} onClick={() => setView('preview')}>Pretpregled</button>
        </div>
        <div className={`page-editor show-${view}`}>
          <div className="stack editor-pane">
            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
              <label>Lokacija (adresa ili naziv mjesta)
                <input value={locationName} onChange={(e) => setLocationName(e.target.value)} maxLength={200} placeholder="npr. SRC Mladost, Jarunska 5, Zagreb" />
              </label>
              <label>Točna poveznica na kartu (neobavezno)
                <input value={locationUrl} onChange={(e) => setLocationUrl(e.target.value)} maxLength={500} placeholder="https://maps.app.goo.gl/…" />
              </label>
            </div>

            <div>
              <div className="small muted" style={{ marginBottom: '.3rem' }}>Naslovna slika</div>
              <div className="row">
                {cover ? <img className="thumb" src={imageSrc(cover)} alt="Naslovna slika" /> : <span className="small muted">nije odabrana</span>}
                <button type="button" className="sm" onClick={() => pick('cover')} disabled={busy}><Icon name="image" size={16} /> Učitaj</button>
                {cover && <button type="button" className="sm" onClick={() => setCover(null)}>Ukloni</button>}
              </div>
            </div>

            <div>
              <div className="toolbar" role="toolbar" aria-label="Oblikovanje">
                <button type="button" className="sm" title="Naslov" onClick={tool((el) => prefixLine(el, '## '))}><strong>N</strong></button>
                <button type="button" className="sm" title="Podebljano" onClick={tool((el) => wrapSelection(el, '**', '**', 'podebljano'))}><strong>B</strong></button>
                <button type="button" className="sm" title="Nakošeno" onClick={tool((el) => wrapSelection(el, '*', '*', 'nakošeno'))}><em>I</em></button>
                <button type="button" className="sm" title="Poveznica" onClick={addLink}><Icon name="link" size={16} /></button>
                <button type="button" className="sm" title="Popis" onClick={tool((el) => prefixLine(el, '- '))}>• Popis</button>
                <button type="button" className="sm" title="Napomena" onClick={tool((el) => prefixLine(el, '> '))}>❝ Napomena</button>
                <button type="button" className="sm" title="Crta" onClick={tool((el) => insertBlock(el, '---'))}>―</button>
                <button type="button" className="sm" title="Slika" onClick={() => pick('text')} disabled={busy}><Icon name="image" size={16} /> Slika</button>
              </div>
              <textarea ref={area} className="md-input" value={md} onChange={(e) => setMd(e.target.value)} maxLength={MAX_MD} rows={16}
                placeholder={'# Dobrodošli\n\nIgra se svake subote od 10 sati. **Prijave do 1. lipnja.**\n\n- Kotizacija: 50 € po ekipi\n- Pravila: [pravilnik](https://…)\n\n> Ponesite osobnu iskaznicu.'} />
              <div className="row between small muted">
                <span># naslov · **podebljano** · *nakošeno* · [tekst](https://…) · - popis · &gt; napomena</span>
                <span>{md.length.toLocaleString('hr-HR')} / {MAX_MD.toLocaleString('hr-HR')}</span>
              </div>
            </div>

            {images.length > 0 && (
              <div>
                <div className="small muted" style={{ marginBottom: '.3rem' }}>Učitane slike</div>
                <div className="image-strip">
                  {images.map((img) => (
                    <div key={img.id} className="image-tile">
                      <img src={imageSrc(img.id)} alt="" />
                      <div className="row" style={{ gap: '.25rem' }}>
                        <button type="button" className="sm" onClick={() => insertImage(img)} title="Umetni u opis">Umetni</button>
                        <button type="button" className="sm" onClick={() => setCover(img.id)} title="Postavi kao naslovnu" disabled={cover === img.id}>Naslovna</button>
                        <button type="button" className="sm danger" onClick={() => removeImage(img)} aria-label="Obriši sliku"><Icon name="trash" size={14} /></button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="preview-pane" aria-label="Pretpregled">
            <div className="small muted" style={{ marginBottom: '.4rem' }}>Pretpregled – ovako stranicu vide ostali</div>
            <div className="preview-frame">
              <Cover id={cover} />
              <h1 style={{ margin: '.2rem 0 .6rem' }}>{league.name}</h1>
              <AboutView page={draft} emptyHint="Ovdje će se pojaviti opis." />
            </div>
          </div>
        </div>

        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => onFile(e.target.files?.[0])} />
        <ErrorBox msg={error} />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" onClick={onClose}>Odustani</button>
          <button className="primary" disabled={busy}>{busy ? 'Spremam…' : 'Spremi stranicu'}</button>
        </div>
      </form>
    </Modal>
  );
}
