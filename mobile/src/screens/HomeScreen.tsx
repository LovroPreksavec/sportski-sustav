import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { get, del, type Booking, type Watch } from '../api';
import { useAuth } from '../auth';
import { useTheme } from '../theme';
import { Banner, Btn, Card, Empty, fmt, H1, Muted, T } from '../ui';
import { IconText } from '../icons';

export default function HomeScreen() {
  const { user } = useAuth();
  const { p } = useTheme();
  const nav = useNavigation<any>();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [watches, setWatches] = useState<Watch[]>([]);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const from = new Date().toISOString(), to = new Date(Date.now() + 14 * 86400000).toISOString();
      const [b, w] = await Promise.all([get<Booking[]>(`/bookings?mine=true&from=${from}&to=${to}`), get<Watch[]>('/watches')]);
      setBookings(b); setWatches(w); setError('');
    } catch (e) { setError((e as Error).message); }
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <View><H1>Bok, {user?.name.split(' ')[0]}</H1><Muted>Tvoji nadolazeći termini</Muted></View>
      {!!error && <Banner kind="error">{error}</Banner>}
      {bookings.length === 0 && !error && <Empty>Nemaš nadolazećih rezervacija.</Empty>}
      {bookings.map((b) => (
        <Card key={b.id}>
          <T bold>{b.title}</T>
          <Muted>{b.venueName} · {fmt(b.start)}</Muted>
          {b.checkedIn && <IconText name="check" color={p.ok}>Prijavljen</IconText>}
        </Card>
      ))}

      <View style={{ marginTop: 8 }}><IconText name="bell" bold>Javi mi kad se oslobodi termin</IconText></View>
      {watches.map((w) => (
        <Card key={w.id}>
          <T bold>{w.venueName}</T><Muted>{fmt(w.start)} – {new Date(w.end).toLocaleTimeString('hr-HR', { hour: '2-digit', minute: '2-digit' })}</Muted>
          <Btn kind="ghost" title="Prestani pratiti" onPress={async () => { await del(`/watches/${w.id}`); void load(); }} />
        </Card>
      ))}
      <Btn kind="ghost" title="+ Prati zauzeti termin" onPress={() => nav.navigate('Watch')} />
    </ScrollView>
  );
}
