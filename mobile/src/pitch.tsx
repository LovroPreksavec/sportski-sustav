import { useRef, useState, type ReactNode } from 'react';
import { Animated, PanResponder, Pressable, View, type GestureResponderEvent, type PanResponderGestureState, type ViewInstance } from 'react-native';
import type { Formation, Player, Position } from './api';
import { useTheme } from './theme';
import { Muted, T } from './ui';

export const POSITION_LABEL: Record<Position, string> = { GK: 'Vratar', DEF: 'Obrana', MID: 'Vezni red', FWD: 'Napad' };
export const POSITION_SHORT: Record<Position, string> = { GK: 'VR', DEF: 'OBR', MID: 'VEZ', FWD: 'NAP' };
/** Linije odozgo prema dolje, kao na terenu: napad, vezni red, obrana, vratar. Istim se redom i broje. */
export const PITCH_LINES: Position[] = ['FWD', 'MID', 'DEF', 'GK'];

type Zone = Position | 'BENCH';
/** Izmjena jednog igrača: linija, prva postava i mjesto unutar linije (slijeva nadesno). */
export type LineupUpdate = { id: string; position?: Position; starter?: boolean; order?: number };
type Rect = { x: number; y: number; w: number; h: number };
/** Mjesto umetanja u zoni i oznaka (u koordinatama prozora) gdje će igrač pasti. */
type Slot = { zone: Zone; index: number; caret: Rect | null };
/** Pomak (px) nakon kojeg dodir postaje povlačenje. */
const DRAG_THRESHOLD = 8;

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

/**
 * Mjesto u zoni ispod prsta: red dresova najbliži po visini (linija se može prelomiti u više redova),
 * pa u tom redu prvi dres čija je sredina desno od prsta. Indeks je u redoslijedu bez povučenog igrača.
 */
function slotIn(zone: Zone, rects: Rect[], x: number, y: number): Slot {
  if (!rects.length) return { zone, index: 0, caret: null };
  const dist = (r: Rect) => (y < r.y ? r.y - y : y > r.y + r.h ? y - r.y - r.h : 0);
  const nearest = rects.reduce((a, r) => (dist(r) < dist(a) ? r : a));
  const row = rects.map((_, i) => i).filter((i) => Math.abs(rects[i].y - nearest.y) < 4);
  const before = row.find((i) => x < rects[i].x + rects[i].w / 2);
  const last = row[row.length - 1];
  const ref = rects[before ?? last];
  return {
    zone, index: before ?? last + 1,
    caret: { x: before !== undefined ? ref.x - 5 : ref.x + ref.w + 1, y: ref.y, w: 4, h: ref.h },
  };
}

const surname = (name: string) => name.trim().split(/\s+/).slice(-1)[0];

function JerseyBody({ p, selected, faded }: { p: Player; selected?: boolean; faded?: boolean }) {
  const { p: c } = useTheme();
  return (
    <View style={{
      backgroundColor: c.surface, borderColor: selected ? c.accent : c.border, borderWidth: selected ? 2 : 1, borderRadius: 10,
      paddingVertical: 4, paddingHorizontal: 8, alignItems: 'center', minWidth: 64, opacity: faded ? 0.35 : 1,
    }}>
      <T bold style={{ color: c.accent, fontSize: 13 }}>{p.shirtNumber ?? '–'}</T>
      <T style={{ fontSize: 11 }} numberOfLines={1}>{surname(p.name)}</T>
    </View>
  );
}

/** Dres koji se može povući prstom; kratak dodir ga odabere. */
function DraggableJersey({ p, selected, dragging, viewRef, onTouch, onTap, onDragStart, onDragMove, onDrop }: {
  p: Player; selected: boolean; dragging: boolean; onTap: () => void;
  viewRef: (v: ViewInstance | null) => void;
  /** Prst je na dresu (true) ili je pušten (false) – za gašenje pomicanja stranice. */
  onTouch: (down: boolean) => void;
  onDragStart: (g: PanResponderGestureState) => void;
  onDragMove: (g: PanResponderGestureState) => void;
  onDrop: (g: PanResponderGestureState | null) => void;
}) {
  // PanResponder se stvara jednom, pa kroz ref uvijek zove najnovije funkcije.
  const cb = useRef({ onTouch, onTap, onDragStart, onDragMove, onDrop });
  cb.current = { onTouch, onTap, onDragStart, onDragMove, onDrop };
  const moved = useRef(false);
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    // Dok se igrač vuče, popis ne smije preuzeti pokret (inače bi se stranica pomicala).
    onPanResponderTerminationRequest: () => false,
    // Pomicanje stranice se gasi već pri dodiru: na Androidu bi ga popis inače preuzeo prije praga povlačenja.
    onPanResponderGrant: () => { moved.current = false; cb.current.onTouch(true); },
    onPanResponderMove: (_e: GestureResponderEvent, g) => {
      if (!moved.current && Math.hypot(g.dx, g.dy) > DRAG_THRESHOLD) { moved.current = true; cb.current.onDragStart(g); }
      if (moved.current) cb.current.onDragMove(g);
    },
    onPanResponderRelease: (_e, g) => {
      if (moved.current) cb.current.onDrop(g); else cb.current.onTap();
      moved.current = false; cb.current.onTouch(false);
    },
    onPanResponderTerminate: () => { if (moved.current) cb.current.onDrop(null); moved.current = false; cb.current.onTouch(false); },
  })).current;
  return (
    <View ref={viewRef} collapsable={false} {...pan.panHandlers} accessible accessibilityRole="button"
      accessibilityLabel={`${p.name}, ${POSITION_LABEL[p.position]}${p.starter ? '' : ', klupa'}`}
      accessibilityHint="Povuci na drugo mjesto u liniji, na drugu liniju ili na klupu, ili dodirni pa odaberi liniju."
      accessibilityState={{ selected }}>
      <JerseyBody p={p} selected={selected} faded={dragging} />
    </View>
  );
}

/**
 * Formacija na terenu s klupom ispod. Tko vodi ekipu premješta igrače povlačenjem prstom: na drugo mjesto
 * u istoj liniji (npr. desetku u sredinu veznog reda), na drugu liniju ili na klupu. Može i dodirom:
 * dodir na igrača ga odabere, dodir na liniju ili klupu ga premjesti na njezin kraj.
 */
export function Pitch({ players, formation, editable = false, onChange, onDragChange }: {
  players: Player[]; formation: Formation; editable?: boolean;
  onChange?: (updates: LineupUpdate[]) => void;
  /** Dok traje povlačenje roditelj gasi pomicanje stranice. */
  onDragChange?: (dragging: boolean) => void;
}) {
  const { p: c } = useTheme();
  const [selected, setSelected] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [slot, setSlot] = useState<Slot | null>(null);
  const hover = slot?.zone ?? null;
  const wrapRef = useRef<ViewInstance>(null);
  const wrapPos = useRef({ x: 0, y: 0 });
  const zoneViews = useRef(new Map<Zone, ViewInstance>());
  const zoneRects = useRef(new Map<Zone, Rect>());
  const jerseyViews = useRef(new Map<string, ViewInstance>());
  const jerseyRects = useRef(new Map<string, Rect>());
  const ghost = useRef(new Animated.ValueXY()).current;

  const byId = (id: string | null) => players.find((x) => x.id === id);
  const bench = inZone(players, 'BENCH');

  /** Položaji zona i dresova na ekranu se mjere na početku povlačenja (stranica se mogla pomaknuti). */
  function measure() {
    wrapRef.current?.measureInWindow((x, y) => { wrapPos.current = { x, y }; });
    for (const [zone, v] of zoneViews.current) {
      v.measureInWindow((x, y, w, h) => zoneRects.current.set(zone, { x, y, w, h }));
    }
    jerseyRects.current.clear();
    for (const [id, v] of jerseyViews.current) {
      v.measureInWindow((x, y, w, h) => jerseyRects.current.set(id, { x, y, w, h }));
    }
  }
  const zoneAt = (x: number, y: number): Zone | null => {
    for (const [zone, r] of zoneRects.current) if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return zone;
    return null;
  };

  /** Zona i mjesto ispod prsta, iz dresova te zone (bez povučenog). */
  function slotAt(x: number, y: number, dragId: string): Slot | null {
    const zone = zoneAt(x, y);
    if (!zone) return null;
    const rects = inZone(players, zone, dragId).map((pl) => jerseyRects.current.get(pl.id)).filter((r): r is Rect => !!r);
    return slotIn(zone, rects, x, y);
  }

  function moveTo(id: string | null, zone: Zone, index?: number) {
    const pl = byId(id);
    setSelected(null);
    if (!pl || !onChange) return;
    const updates = planMove(players, pl, zone, index);
    if (updates) onChange(updates);
  }

  const zoneRef = (zone: Zone) => (v: ViewInstance | null) => { if (v) zoneViews.current.set(zone, v); else zoneViews.current.delete(zone); };
  const jerseyRef = (id: string) => (v: ViewInstance | null) => { if (v) jerseyViews.current.set(id, v); else jerseyViews.current.delete(id); };
  const target = (zone: Zone) => { const sel = byId(selected); return editable && !!sel && zoneOf(sel) !== zone; };
  const zoneStyle = (zone: Zone) => ({
    borderRadius: 10, borderWidth: 2, borderStyle: 'dashed' as const,
    borderColor: hover === zone ? c.accent : target(zone) ? c.accent + '88' : 'transparent',
    backgroundColor: hover === zone ? c.accent + '22' : 'transparent',
  });

  const jersey = (pl: Player) => (editable ? (
    <DraggableJersey key={pl.id} p={pl} selected={selected === pl.id} dragging={dragId === pl.id} viewRef={jerseyRef(pl.id)}
      onTouch={(down) => onDragChange?.(down)}
      onTap={() => setSelected(selected === pl.id ? null : pl.id)}
      onDragStart={(g) => {
        measure(); setSelected(null); setDragId(pl.id);
        ghost.setValue({ x: g.moveX - wrapPos.current.x, y: g.moveY - wrapPos.current.y });
      }}
      onDragMove={(g) => {
        ghost.setValue({ x: g.moveX - wrapPos.current.x, y: g.moveY - wrapPos.current.y });
        const next = slotAt(g.moveX, g.moveY, pl.id);
        // Novo stanje samo kad se mjesto promijeni, da se teren ne iscrtava pri svakom pomaku prsta.
        if (next?.zone !== slot?.zone || next?.index !== slot?.index) setSlot(next);
      }}
      onDrop={(g) => {
        const s = g ? slotAt(g.moveX, g.moveY, pl.id) : null;
        setDragId(null); setSlot(null);
        if (s) moveTo(pl.id, s.zone, s.index);
      }} />
  ) : <JerseyBody key={pl.id} p={pl} />);

  /**
   * Zona se može i dodirnuti kad je igrač odabran. Obična funkcija, ne komponenta:
   * komponenta definirana ovdje bi se pri svakoj promjeni stanja ponovno montirala i prekinula povlačenje.
   */
  const zoneView = (zone: Zone, style: object, children: ReactNode) => (
    <Pressable key={zone} ref={zoneRef(zone)} disabled={!target(zone)} onPress={() => moveTo(selected, zone)}
      accessibilityRole={target(zone) ? 'button' : undefined}
      accessibilityLabel={target(zone) ? (zone === 'BENCH' ? 'Pošalji na klupu' : `Premjesti: ${POSITION_LABEL[zone]}`) : undefined}
      style={[zoneStyle(zone), style]}>
      {children}
    </Pressable>
  );

  const dragged = byId(dragId);
  return (
    <View ref={wrapRef} style={{ gap: 10 }} collapsable={false}>
      <View accessibilityLabel={`Formacija ${formation.label || 'nije složena'}`}
        style={{ backgroundColor: c.accentSoft, borderColor: c.border, borderWidth: 1, borderRadius: 14, padding: 8, gap: 6 }}>
        {PITCH_LINES.map((pos) => {
          const line = inZone(players, pos);
          return (
            zoneView(pos, { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 52, padding: 4 }, <>
              <Muted style={{ width: 34, fontWeight: '700' }}>{POSITION_SHORT[pos]}{line.length ? ` ${line.length}` : ''}</Muted>
              <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6 }}>
                {line.map(jersey)}
              </View>
            </>)
          );
        })}
      </View>
      {zoneView('BENCH', { backgroundColor: c.surface2, padding: 10, gap: 6, minHeight: 70 }, <>
        <T bold>Klupa ({bench.length})</T>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {bench.length ? bench.map(jersey) : <Muted>{editable ? 'Povuci igrača ovamo da ga skloniš iz prve postave.' : 'Nitko nije na klupi.'}</Muted>}
        </View>
      </>)}
      {editable && (
        <Muted>
          {selected
            ? `Odabran je ${byId(selected)?.name} – dodirni liniju ili klupu (ponovni dodir na igrača poništava).`
            : 'Povuci igrača na drugo mjesto u liniji (npr. desetku u sredinu veznog reda), na drugu liniju ili na klupu. Može i dodirom: igrač, pa linija.'}
        </Muted>
      )}
      {slot?.caret && (
        <View pointerEvents="none" style={{
          position: 'absolute', left: slot.caret.x - wrapPos.current.x, top: slot.caret.y - wrapPos.current.y,
          width: slot.caret.w, height: slot.caret.h, borderRadius: 2, backgroundColor: c.accent, zIndex: 9,
        }} />
      )}
      {dragged && (
        <Animated.View pointerEvents="none"
          style={{ position: 'absolute', left: 0, top: 0, transform: [...ghost.getTranslateTransform(), { translateX: -36 }, { translateY: -30 }, { rotate: '-4deg' }], elevation: 8, zIndex: 10 }}>
          <JerseyBody p={dragged} selected />
        </Animated.View>
      )}
    </View>
  );
}
