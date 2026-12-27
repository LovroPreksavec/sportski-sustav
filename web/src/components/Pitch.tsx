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
export type LineupChange = { position?: Position; starter: boolean };

/** Pomak (px) nakon kojeg pritisak postaje povlačenje, a ne dodir. */
const DRAG_THRESHOLD = 6;

/** Promjena koju spuštanje igrača u zonu donosi; null ako se ništa ne mijenja. */
function changeFor(p: Player, zone: Zone): LineupChange | null {
  if (zone === 'BENCH') return p.starter ? { starter: false } : null;
  return p.starter && p.position === zone ? null : { position: zone, starter: true };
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
    <button type="button" className={`jersey drag${selected ? ' selected' : ''}${dragging ? ' dragging' : ''}`}
      title={`${title} – povuci na drugu liniju ili na klupu`} aria-pressed={selected}
      aria-label={`${p.name}, ${POSITION_LABEL[p.position]}${p.starter ? '' : ', klupa'}. Odaberi pa odaberi liniju ili klupu.`}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}>
      {body}
    </button>
  );
}

/**
 * Formacija na terenu s klupom ispod. Napad je gore, vratar dolje.
 *
 * Tko vodi ekipu premješta igrače povlačenjem (miš ili prst) na drugu liniju ili na klupu.
 * Isto se može i bez povlačenja: dodir/Enter na igrača ga odabere, a dodir/Enter na liniju ga premjesti.
 */
export default function Pitch({ players, formation, editable = false, onMove }: {
  players: Player[]; formation: Formation; editable?: boolean;
  onMove?: (player: Player, change: LineupChange) => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; x: number; y: number; sx: number; sy: number; moved: boolean } | null>(null);
  const [hover, setHover] = useState<Zone | null>(null);

  // Escape poništava odabir.
  useEffect(() => {
    if (!selected) return;
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && setSelected(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);

  const byId = (id: string | null) => players.find((p) => p.id === id);
  const starters = players.filter((p) => p.starter);
  const bench = players.filter((p) => !p.starter);

  function moveTo(id: string | null, zone: Zone) {
    const p = byId(id);
    setSelected(null);
    if (!p || !onMove) return;
    const change = changeFor(p, zone);
    if (change) onMove(p, change);
  }

  /** Zona ispod pokazivača (sablasni dres ne hvata pokazivač, pa se vidi što je ispod). */
  function zoneAt(x: number, y: number): Zone | null {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-zone]');
    return (el?.dataset.zone as Zone | undefined) ?? null;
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
      if (moved) setHover(zoneAt(e.clientX, e.clientY));
    },
    onPointerUp: (e: PointerEvent<HTMLElement>) => {
      if (!drag || drag.id !== p.id) return;
      if (drag.moved) {
        const zone = e.type === 'pointercancel' ? null : zoneAt(e.clientX, e.clientY);
        if (zone) moveTo(p.id, zone);
      } else {
        // Dodir bez povlačenja: odabir (drugi dodir na istog igrača poništava odabir).
        setSelected(selected === p.id ? null : p.id);
      }
      setDrag(null); setHover(null);
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      setSelected(selected === p.id ? null : p.id);
    },
  });

  const zoneProps = (zone: Zone) => {
    const active = editable && !!selected && !!byId(selected) && !!changeFor(byId(selected)!, zone);
    return {
      'data-zone': zone,
      className: `${hover === zone ? ' drop-hover' : ''}${active ? ' drop-target' : ''}`,
      ...(active ? {
        role: 'button', tabIndex: 0,
        'aria-label': zone === 'BENCH' ? `Pošalji ${byId(selected)!.name} na klupu` : `Premjesti ${byId(selected)!.name}: ${POSITION_LABEL[zone]}`,
        // Dodir na drugi dres odabire njega (to rješava sam dres), a ne premješta odabranog.
        onClick: (e: MouseEvent<HTMLElement>) => { if (!(e.target as HTMLElement).closest('.jersey')) moveTo(selected, zone); },
        onKeyDown: (e: KeyboardEvent<HTMLElement>) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); moveTo(selected, zone); } },
      } : {}),
    };
  };

  const dragged = drag?.moved ? byId(drag.id) : undefined;
  const jersey = (p: Player) => (
    <Jersey key={p.id} p={p} editable={editable} selected={selected === p.id} dragging={drag?.moved && drag.id === p.id}
      {...(editable ? handlers(p) : {})} />
  );

  return (
    <div className="pitch-wrap">
      <div className={`pitch${editable ? ' editable' : ''}`} aria-label={`Formacija ${formation.label || 'nije složena'}`}>
        {LINES.map((pos) => {
          const z = zoneProps(pos);
          const line = starters.filter((p) => p.position === pos);
          return (
            <div key={pos} {...z} className={`pitch-line${line.length ? '' : ' empty-line'}${z.className}`}>
              <span className="line-tag" title={POSITION_LABEL[pos]}>{POSITION_SHORT[pos]} {line.length > 0 && <b>{line.length}</b>}</span>
              {line.map(jersey)}
            </div>
          );
        })}
      </div>
      {(() => {
        const z = zoneProps('BENCH');
        return (
          <div {...z} className={`bench${z.className}`}>
            <div className="bench-title">Klupa <span className="muted">({bench.length})</span></div>
            <div className="bench-players">
              {bench.length ? bench.map(jersey) : <span className="small muted">{editable ? 'Povuci igrača ovamo da ga skloniš iz prve postave.' : 'Nitko nije na klupi.'}</span>}
            </div>
          </div>
        );
      })()}
      {editable && (
        <p className="small muted">
          {selected
            ? <>Odabran je <strong>{byId(selected)?.name}</strong> – dodirni liniju ili klupu (Esc poništava).</>
            : 'Povuci igrača na drugu liniju ili na klupu. Može i bez povlačenja: dodirni igrača, pa liniju.'}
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
