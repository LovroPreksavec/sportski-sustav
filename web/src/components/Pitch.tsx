import { useEffect, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import type { Formation, Player, Position } from '../api';
import { PITCH_LINES as LINES, POSITION_LABEL, POSITION_SHORT } from '../util';

/** Kratko ime za dres: "Marko Marić" -> "M. Marić". */
const shortName = (name: string) => {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(' ')}` : name;
};

/** Kamo igrač može otići: jedna od linija (prva postava) ili klupa. */
export type Zone = Position | 'BENCH';
/** Izmjena jednog igrača: linija, prva postava i mjesto unutar linije (slijeva nadesno). */
export type LineupUpdate = { id: string; position?: Position; starter?: boolean; order?: number };

/** Pomak (px) nakon kojeg pritisak postaje povlačenje, a ne dodir. */
const DRAG_THRESHOLD = 6;

const zoneOf = (p: Player): Zone => (p.starter ? p.position : 'BENCH');

/** Igrači zone redom kojim stoje: složeno mjesto prvo, nesloženi zadržavaju redoslijed s poslužitelja. */
function inZone(players: Player[], zone: Zone, except?: string) {
  return players
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => zoneOf(p) === zone && p.id !== except)
    .sort((a, b) => (a.p.order ?? 1e6) - (b.p.order ?? 1e6) || a.i - b.i)
    .map(({ p }) => p);
}

/**
 * Izmjene kad se igrač spusti u zonu na zadano mjesto (bez mjesta: na kraj).
 * Svi igrači te zone dobivaju novo mjesto, a premješteni i novu liniju. Null ako se ništa ne mijenja.
 */
function planMove(players: Player[], p: Player, zone: Zone, index?: number): LineupUpdate[] | null {
  const others = inZone(players, zone, p.id);
  const at = Math.max(0, Math.min(index ?? others.length, others.length));
  const list = [...others.slice(0, at), p, ...others.slice(at)];
  const moved = zoneOf(p) !== zone;
  if (!moved && inZone(players, zone).map((x) => x.id).join() === list.map((x) => x.id).join()) return null;
  const change = zone === 'BENCH' ? { starter: false } : { position: zone, starter: true };
  return list.map((x, i) => ({ id: x.id, order: i, ...(x.id === p.id && moved ? change : {}) }));
}

/** Mjesto umetanja ispod pokazivača i položaj oznake (unutar zone). */
interface Slot { zone: Zone; index: number; caret: { left: number; top: number; height: number } | null }

/**
 * Koje mjesto u zoni odgovara pokazivaču: red dresova najbliži po visini (linija se može prelomiti u
 * više redova), pa u tom redu prvi dres čija je sredina desno od pokazivača. Indeks je u redoslijedu bez
 * povučenog igrača.
 */
function slotIn(zoneEl: HTMLElement, zone: Zone, x: number, y: number, dragId: string): Slot {
  const box = zoneEl.getBoundingClientRect();
  const rects = [...zoneEl.querySelectorAll<HTMLElement>('[data-pid]')]
    .filter((e) => e.dataset.pid !== dragId)
    .map((e) => e.getBoundingClientRect());
  if (!rects.length) return { zone, index: 0, caret: null };
  const dist = (r: DOMRect) => (y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0);
  const nearest = rects.reduce((a, r) => (dist(r) < dist(a) ? r : a));
  const row = rects.map((_, i) => i).filter((i) => Math.abs(rects[i].top - nearest.top) < 4);
  const before = row.find((i) => x < rects[i].left + rects[i].width / 2);
  const last = row[row.length - 1];
  const ref = rects[before ?? last];
  return {
    zone,
    index: before ?? last + 1,
    caret: { left: (before !== undefined ? ref.left - 6 : ref.right + 2) - box.left, top: ref.top - box.top, height: ref.height },
  };
}

function Jersey({ p, selected, dragging, editable, onPointerDown, onPointerMove, onPointerUp, onKeyDown }: {
  p: Player; selected?: boolean; dragging?: boolean; editable?: boolean;
  onPointerDown?: (e: PointerEvent<HTMLElement>) => void; onPointerMove?: (e: PointerEvent<HTMLElement>) => void;
  onPointerUp?: (e: PointerEvent<HTMLElement>) => void; onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void;
}) {
  const body = <><span className="num">{p.shirtNumber ?? '–'}</span><span className="nm">{shortName(p.name)}</span></>;
  const title = `${p.name} · ${POSITION_LABEL[p.position]}${p.starter ? '' : ' (klupa)'}`;
  if (!editable) return <div className="jersey" title={title}>{body}</div>;
  return (
    <button type="button" data-pid={p.id} className={`jersey drag${selected ? ' selected' : ''}${dragging ? ' dragging' : ''}`}
      title={`${title} – povuci na drugo mjesto, liniju ili na klupu`} aria-pressed={selected}
      aria-label={`${p.name}, ${POSITION_LABEL[p.position]}${p.starter ? '' : ', klupa'}. Odaberi, pa strelicama lijevo/desno pomakni unutar linije ili odaberi drugu liniju.`}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}>
      {body}
    </button>
  );
}

/**
 * Formacija na terenu s klupom ispod. Napad je gore, vratar dolje.
 *
 * Tko vodi ekipu povlači igrače (miš ili prst) na drugo mjesto u istoj liniji, na drugu liniju ili na klupu
 * – npr. desetku u sredinu veznog reda. Isto se može i bez povlačenja: dodir/Enter odabere igrača, dodir na
 * liniju ga premjesti na njezin kraj, a strelice lijevo/desno ga pomiču unutar linije.
 */
export default function Pitch({ players, formation, editable = false, onChange }: {
  players: Player[]; formation: Formation; editable?: boolean;
  onChange?: (updates: LineupUpdate[]) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; sx: number; sy: number; moved: boolean } | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);

  // Escape poništava odabir.
  useEffect(() => {
    if (!selected) return;
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && setSelected(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);

  const byId = (id: string | null) => players.find((p) => p.id === id);

  function moveTo(id: string | null, zone: Zone, index?: number) {
    const p = byId(id);
    if (!p || !onChange) return;
    const updates = planMove(players, p, zone, index);
    if (updates) onChange(updates);
  }

  /** Zona i mjesto ispod pokazivača (sablasni dres ne hvata pokazivač, pa se vidi što je ispod). */
  function slotAt(x: number, y: number, dragId: string): Slot | null {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-zone]');
    const zone = el?.dataset.zone as Zone | undefined;
    return el && zone ? slotIn(el, zone, x, y, dragId) : null;
  }

  const handlers = (p: Player) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ id: p.id, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false });
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (!drag || drag.id !== p.id) return;
      const moved = drag.moved || Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > DRAG_THRESHOLD;
      setDrag({ ...drag, x: e.clientX, y: e.clientY, moved });
      if (moved) setSlot(slotAt(e.clientX, e.clientY, p.id));
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      if (!drag || drag.id !== p.id) return;
      if (drag.moved) {
        const s = e.type === 'pointercancel' ? null : slotAt(e.clientX, e.clientY, p.id);
        if (s) { setSelected(null); moveTo(p.id, s.zone, s.index); }
      } else {
        // Dodir bez povlačenja: odabir (drugi dodir na istog igrača poništava odabir).
        setSelected(selected === p.id ? null : p.id);
      }
      setDrag(null); setSlot(null);
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setSelected(selected === p.id ? null : p.id);
      } else if (selected === p.id && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        // Pomak za jedno mjesto unutar linije; igrač ostaje odabran, pa se može pomicati dalje.
        e.preventDefault();
        const i = inZone(players, zoneOf(p)).findIndex((x) => x.id === p.id);
        moveTo(p.id, zoneOf(p), i + (e.key === 'ArrowLeft' ? -1 : 1));
      }
    },
  });

  const zoneProps = (zone: Zone) => {
    const sel = byId(selected);
    const active = editable && !!sel && zoneOf(sel) !== zone;
    return {
      'data-zone': zone,
      className: `${slot?.zone === zone ? ' drop-hover' : ''}${active ? ' drop-target' : ''}`,
      ...(active ? {
        role: 'button', tabIndex: 0,
        'aria-label': zone === 'BENCH' ? `Pošalji ${sel.name} na klupu` : `Premjesti ${sel.name}: ${POSITION_LABEL[zone]}`,
        // Dodir na drugi dres odabire njega (to rješava sam dres), a ne premješta odabranog.
        onClick: (e: MouseEvent<HTMLElement>) => {
          if ((e.target as HTMLElement).closest('.jersey')) return;
          setSelected(null); moveTo(selected, zone);
        },
        onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(null); moveTo(selected, zone); }
        },
      } : {}),
    };
  };

  const dragged = drag?.moved ? byId(drag.id) : undefined;
  const jersey = (p: Player) => (
    <Jersey key={p.id} p={p} editable={editable} selected={selected === p.id} dragging={drag?.moved && drag.id === p.id}
      {...(editable ? handlers(p) : {})} />
  );
  /** Oznaka mjesta umetanja – apsolutno postavljena, pa ne pomiče dresove dok se povlači. */
  const caret = (zone: Zone) => (slot?.zone === zone && slot.caret
    ? <span className="drop-caret" style={{ left: slot.caret.left, top: slot.caret.top, height: slot.caret.height }} aria-hidden />
    : null);
  const bench = inZone(players, 'BENCH');
  const benchZone = zoneProps('BENCH');

  return (
    <div className="pitch-wrap">
      <div className={`pitch${editable ? ' editable' : ''}`} aria-label={`Formacija ${formation.label || 'nije složena'}`}>
        {LINES.map((pos) => {
          const z = zoneProps(pos);
          const line = inZone(players, pos);
          return (
            <div key={pos} {...z} className={`pitch-line${line.length ? '' : ' empty-line'}${z.className}`}>
              <span className="line-tag" title={POSITION_LABEL[pos]}>{POSITION_SHORT[pos]} {line.length > 0 && <b>{line.length}</b>}</span>
              {line.map(jersey)}
              {caret(pos)}
            </div>
          );
        })}
      </div>
      <div {...benchZone} className={`bench${benchZone.className}`}>
        <div className="bench-title">Klupa <span className="muted">({bench.length})</span></div>
        <div className="bench-players">
          {bench.length ? bench.map(jersey) : <span className="small muted">{editable ? 'Povuci igrača ovamo da ga skloniš iz prve postave.' : 'Nitko nije na klupi.'}</span>}
        </div>
        {caret('BENCH')}
      </div>
      {editable && (
        <p className="small muted">
          {selected
            ? <>Odabran je <strong>{byId(selected)?.name}</strong> – strelice ←/→ ga pomiču unutar linije, dodir na drugu liniju ili klupu ga premješta (Esc poništava).</>
            : 'Povuci igrača na drugo mjesto u liniji (npr. desetku u sredinu veznog reda), na drugu liniju ili na klupu.'}
        </p>
      )}
      {dragged && (
        <div className="drag-ghost" style={{ left: drag!.x, top: drag!.y }} aria-hidden>
          <div className="jersey"><span className="num">{dragged.shirtNumber ?? '–'}</span><span className="nm">{shortName(dragged.name)}</span></div>
        </div>
      )}
    </div>
  );
}
