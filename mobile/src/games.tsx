import { useState } from 'react';
import { Pressable, View } from 'react-native';
import * as Location from 'expo-location';
import { post, put, type Game } from './api';
import { useTheme } from './theme';
import { Banner, Btn, Card, Chip, Field, Muted, T, s } from './ui';
import { Icon } from './icons';

export const RADII = [2, 5, 10, 25] as const;

/** Lokacija uređaja (traži dopuštenje). Poslužitelj je zaokruži na ~1 km. */
export async function locate(): Promise<{ lat: number; lng: number }> {
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== 'granted') throw new Error('Lokacija nije dopuštena. Dopusti je u postavkama mobitela za ovu aplikaciju.');
  const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
  return { lat: pos.coords.latitude, lng: pos.coords.longitude };
}

export const fmtWhen = (iso: string) =>
  new Date(iso).toLocaleString('hr-HR', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

export function GameCard({ g, onPress }: { g: Game; onPress: () => void }) {
  const { p } = useTheme();
  const pct = Math.min(100, Math.round((g.accepted / g.playersNeeded) * 100));
  const tag = g.status === 'cancelled' ? ['Otkazano', p.danger] : g.myStatus === 'invited' ? ['Pozvan si', p.accent]
    : g.myStatus === 'accepted' ? ['Dolaziš', p.ok] : g.spotsLeft === 0 ? ['Popunjeno', p.muted] : null;
  return (
    <Pressable onPress={onPress} accessibilityRole="button">
      <Card>
        <View style={s.row}>
          <T bold style={{ flex: 1, fontSize: 16 }}>{g.title}</T>
          {tag && <T bold style={{ color: tag[1], fontSize: 13 }}>{tag[0]}</T>}
        </View>
        <Muted>{fmtWhen(g.startsAt)} · {g.durationMin} min</Muted>
        <Muted>{g.place}{g.distanceKm !== null ? ` · ~${g.distanceKm} km` : ''}</Muted>
        <Muted>{g.sport} · organizira {g.isOrganizer ? 'ti' : g.organizerName}</Muted>
        <T>Igrača <T bold>{g.accepted}/{g.playersNeeded}</T>{g.spotsLeft > 0 ? ` · fali još ${g.spotsLeft}` : ''}</T>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: p.surface2, overflow: 'hidden' }}>
          <View style={{ width: `${pct}%`, height: '100%', backgroundColor: p.accent }} />
        </View>
      </Card>
    </Pressable>
  );
}

/** Dan za odabir: danas, sutra… (bez birača datuma). */
function days(): { label: string; date: Date }[] {
  const names = ['Danas', 'Sutra'];
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + i);
    return { label: names[i] ?? d.toLocaleDateString('hr-HR', { weekday: 'short', day: 'numeric', month: 'numeric' }), date: d };
  });
}

/** Obrazac nove utakmice ili izmjene postojeće (prikazuje se u skočnom prozoru). */
export function GameForm({ game, onSaved, onCancel }: { game?: Game; onSaved: (g: Game) => void; onCancel: () => void }) {
  const start = game ? new Date(game.startsAt) : (() => { const d = new Date(); d.setHours(d.getHours() + 1, 0, 0, 0); return d; })();
  const startDay = new Date(start); startDay.setHours(0, 0, 0, 0);
  // Utakmica dalje od tjedna dana zadržava svoj dan kao dodatni izbor.
  const week = days();
  const dayList = week.some((d) => d.date.getTime() === startDay.getTime()) || startDay < week[0].date ? week
    : [...week, { label: startDay.toLocaleDateString('hr-HR', { weekday: 'short', day: 'numeric', month: 'numeric' }), date: startDay }];
  const [day, setDay] = useState(Math.max(0, dayList.findIndex((d) => d.date.getTime() === startDay.getTime())));
  const [time, setTime] = useState(hhmm(start));
  const [title, setTitle] = useState(game?.title ?? 'Mali nogomet');
  const [sport, setSport] = useState(game?.sport ?? 'nogomet');
  const [place, setPlace] = useState(game?.place ?? '');
  const [needed, setNeeded] = useState(String(game?.playersNeeded ?? 4));
  const [duration, setDuration] = useState(String(game?.durationMin ?? 90));
  const [note, setNote] = useState(game?.note ?? '');
  const [open, setOpen] = useState(game?.openNearby ?? true);
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function useHere() {
    setError('');
    try { setHere(await locate()); } catch (e) { setError((e as Error).message); }
  }
  async function save() {
    const m = /^(\d{1,2})[:.](\d{2})$/.exec(time.trim());
    if (!m || +m[1] > 23 || +m[2] > 59) { setError('Vrijeme upiši kao 18:00.'); return; }
    const at = new Date(dayList[day].date); at.setHours(+m[1], +m[2], 0, 0);
    setBusy(true); setError('');
    const body = {
      title, sport, place, startsAt: at.toISOString(), playersNeeded: Number(needed) || 1, durationMin: Number(duration) || 90,
      note: note || null, openNearby: open, ...(here ?? {}),
    };
    try { onSaved(game ? await put<Game>(`/games/${game.id}`, body) : await post<Game>('/games', body)); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <>
      <Field label="Naziv" value={title} onChangeText={setTitle} maxLength={80} />
      <Muted>Dan</Muted>
      <View style={s.wrap}>{dayList.map((d, i) => <Chip key={i} label={d.label} active={day === i} onPress={() => setDay(i)} />)}</View>
      <View style={s.row}>
        <View style={{ flex: 1 }}><Field label="Početak" value={time} onChangeText={setTime} placeholder="18:00" keyboardType="numbers-and-punctuation" maxLength={5} /></View>
        <View style={{ flex: 1 }}><Field label="Trajanje (min)" value={duration} onChangeText={setDuration} keyboardType="number-pad" maxLength={3} /></View>
      </View>
      <View style={s.row}>
        <View style={{ flex: 1 }}><Field label="Treba igrača" value={needed} onChangeText={setNeeded} keyboardType="number-pad" maxLength={2} /></View>
        <View style={{ flex: 1 }}><Field label="Sport" value={sport} onChangeText={setSport} maxLength={40} /></View>
      </View>
      <Field label="Gdje se igra" value={place} onChangeText={setPlace} maxLength={200} placeholder="npr. igralište kod OŠ Jarun" />
      <Btn kind="ghost" title={here ? 'Lokacija postavljena ✓' : 'Igra se ovdje (moja lokacija)'} onPress={useHere} />
      <Muted>{here || game?.hasLocation ? 'Po lokaciji se zovu dostupni igrači u okolici.' : 'Bez lokacije se ne mogu zvati igrači u okolici.'}</Muted>
      <Field label="Napomena (neobavezno)" value={note} onChangeText={setNote} maxLength={500} multiline placeholder="npr. ponesite tamne i svijetle majice" />
      <Chip label={open ? '✓ Otvorena: dostupni u okolici je vide' : 'Zatvorena: samo pozvani'} active={open} onPress={() => setOpen(!open)} />
      {!!error && <Banner kind="error">{error}</Banner>}
      <Btn title={game ? 'Spremi' : 'Napravi utakmicu'} busy={busy} disabled={place.trim().length < 2 || title.trim().length < 2} onPress={save} />
      <Btn kind="ghost" title="Odustani" onPress={onCancel} />
    </>
  );
}

/** Dostupnost za igru (s lokacijom uređaja) i dopuštenje da me pozovu po imenu. */
export function AvailabilityCard({ until, invitable, busy, onToggle, onInvitable }: {
  until: string | null; invitable: boolean; busy: boolean; onToggle: (hours: number) => void; onInvitable: (v: boolean) => void;
}) {
  const { p } = useTheme();
  const [hours, setHours] = useState(3);
  const on = !!until;
  return (
    <Card style={on ? { borderColor: p.ok, borderWidth: 2 } : undefined}>
      <View style={s.row}>
        <Icon name="locate" size={20} color={on ? p.ok : p.muted} />
        <T bold style={{ flex: 1 }}>{on ? `Dostupan si za igru do ${hhmm(new Date(until!))}` : 'Nisi označen kao dostupan'}</T>
      </View>
      <Muted>Dostupni dobivaju pozive na utakmice u okolici. Lokacija se sprema zaokružena na ~1 km i nitko je ne vidi, samo približnu udaljenost.</Muted>
      {!on && <View style={s.wrap}>{[1, 2, 3, 6, 12].map((h) => <Chip key={h} label={`${h} h`} active={hours === h} onPress={() => setHours(h)} />)}</View>}
      <Btn kind={on ? 'ghost' : 'primary'} busy={busy} title={on ? 'Više nisam dostupan' : `Dostupan sam sada (${hours} h)`} onPress={() => onToggle(hours)} />
      <Chip label={invitable ? '✓ Mogu me pronaći po imenu i pozvati' : 'Ne mogu me pronaći po imenu'} active={invitable} onPress={() => onInvitable(!invitable)} />
    </Card>
  );
}
