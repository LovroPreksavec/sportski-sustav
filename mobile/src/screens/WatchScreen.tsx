import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { get, post, type Venue } from '../api';
import { Banner, Btn, Chip, Muted, Screen, T, s } from '../ui';

const DAYS = Array.from({ length: 7 }, (_, i) => i);
const HOURS = Array.from({ length: 16 }, (_, i) => i + 7);

/** Odabir termina bez native date pickera: chipovi za dan, sat i trajanje. */
export default function WatchScreen({ navigation }: any) {
  const [venues, setVenues] = useState<Venue[]>([]);
  const [venueId, setVenueId] = useState('');
  const [day, setDay] = useState(1);
  const [hour, setHour] = useState(18);
  const [hours, setHours] = useState(1);
  const [msg, setMsg] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);

  useEffect(() => { get<Venue[]>('/venues').then((v) => { const a = v.filter((x) => x.active); setVenues(a); setVenueId(a[0]?.id ?? ''); }).catch((e) => setMsg({ kind: 'error', text: e.message })); }, []);

  const base = new Date(); base.setDate(base.getDate() + day); base.setHours(hour, 0, 0, 0);
  const end = new Date(+base + hours * 3600000);
  const dayLabel = (d: number) => d === 0 ? 'Danas' : d === 1 ? 'Sutra' : new Date(Date.now() + d * 86400000).toLocaleDateString('hr-HR', { weekday: 'short', day: 'numeric', month: 'numeric' });

  async function save() {
    try {
      await post('/watches', { venueId, startsAt: base.toISOString(), endsAt: end.toISOString() });
      navigation.goBack();
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); }
  }
  return (
    <Screen>
      <Muted>Dobit ćeš push obavijest čim netko otkaže rezervaciju koja se preklapa s ovim terminom.</Muted>
      <T bold>Teren</T><View2>{venues.map((v) => <Chip key={v.id} label={v.name} active={v.id === venueId} onPress={() => setVenueId(v.id)} />)}</View2>
      <T bold>Dan</T><View2>{DAYS.map((d) => <Chip key={d} label={dayLabel(d)} active={d === day} onPress={() => setDay(d)} />)}</View2>
      <T bold>Početak</T><View2>{HOURS.map((h) => <Chip key={h} label={`${h}:00`} active={h === hour} onPress={() => setHour(h)} />)}</View2>
      <T bold>Trajanje</T><View2>{[1, 2, 3].map((h) => <Chip key={h} label={`${h} h`} active={h === hours} onPress={() => setHours(h)} />)}</View2>
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      <Btn title="Prati ovaj termin" onPress={save} disabled={!venueId} />
    </Screen>
  );
}
const View2 = ({ children }: { children: ReactNode }) => <View style={s.wrap}>{children}</View>;
