import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { get, del, type Booking, type TeamApplication, type Watch } from '../api';
import { useAuth } from '../auth';
import { useTheme } from '../theme';
import { Banner, Btn, Card, Empty, fmt, H1, Muted, T, s } from '../ui';
import { Icon, IconText } from '../icons';

const APPLICATION_STATUS: Record<TeamApplication['status'], string> =
  { pending: 'Čeka odluku', approved: 'Prihvaćena', rejected: 'Odbijena', withdrawn: 'Povučena' };

export default function HomeScreen() {
  const { user } = useAuth();
  const { p } = useTheme();
  const nav = useNavigation<any>();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [watches, setWatches] = useState<Watch[]>([]);
  const [apps, setApps] = useState<TeamApplication[]>([]);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const viewer = user?.role === 'viewer';   // obični korisnik: nema rezervacija, ali prati natjecanja

  const load = useCallback(async () => {
    try {
      const from = new Date().toISOString(), to = new Date(Date.now() + 14 * 86400000).toISOString();
      const [b, w, a] = await Promise.all([
        get<Booking[]>(`/bookings?mine=true&from=${from}&to=${to}`),
        get<Watch[]>('/watches'),
        get<TeamApplication[]>(user?.role === 'organizer' ? '/applications?status=pending' : '/applications'),
      ]);
      setBookings(b); setWatches(w); setApps(a); setError('');
    } catch (e) { setError((e as Error).message); }
  }, [user?.role]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <View><H1>Bok, {user?.name.split(' ')[0]}</H1><Muted>{viewer ? 'Što se događa u tvojim ligama' : 'Tvoji nadolazeći termini'}</Muted></View>
      {!!error && <Banner kind="error">{error}</Banner>}
      {viewer && (
        <Card>
          <T bold>Pratiš natjecanja</T>
          <Muted>Pod „Lige” su tablice, raspored i rezultati svih liga i turnira. Ondje možeš i prijaviti svoju ekipu na turnir – time postaješ njezin kapetan i slažeš sastav.</Muted>
          <Btn kind="ghost" title="Otvori lige" onPress={() => nav.navigate('Leagues')} />
        </Card>
      )}
      {bookings.length === 0 && !error && !viewer && <Empty>Nemaš nadolazećih rezervacija.</Empty>}
      {bookings.map((b) => (
        <Card key={b.id}>
          <T bold>{b.title}</T>
          <Muted>{b.venueName} · {fmt(b.start)}</Muted>
          {b.checkedIn && <IconText name="check" color={p.ok}>Prijavljen</IconText>}
        </Card>
      ))}

      {apps.length > 0 && (
        <>
          <View style={{ marginTop: 8 }}>
            <IconText name="trophy" bold>{user?.role === 'organizer' ? 'Prijave koje čekaju odluku' : 'Moje prijave ekipa'}</IconText>
          </View>
          {apps.slice(0, 5).map((a) => (
            <Pressable key={a.id} onPress={() => nav.navigate('Team', { teamId: a.team_id, leagueId: a.league_id })}>
              <Card>
                <View style={s.row}>
                  <View style={{ flex: 1 }}>
                    <T bold>{a.team_name}</T>
                    <Muted>{a.league_name} · {APPLICATION_STATUS[a.status]}{a.player_count ? ` · ${a.player_count} igrača` : ''}</Muted>
                    {!!a.decision_note && <Muted>{a.decision_note}</Muted>}
                  </View>
                  <Icon name="arrowRight" size={18} color={p.muted} />
                </View>
              </Card>
            </Pressable>
          ))}
          {user?.role === 'organizer' && <Muted>Prijave se prihvaćaju ili odbijaju u web aplikaciji (Lige → Prijave).</Muted>}
        </>
      )}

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
