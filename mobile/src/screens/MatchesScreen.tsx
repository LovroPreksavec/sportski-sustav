import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { get, type Match } from '../api';
import { useAuth } from '../auth';
import { subscribePending, type ResultOp } from '../offline';
import { useTheme } from '../theme';
import { Banner, Btn, Card, Empty, fmt, Muted, T } from '../ui';
import { Icon } from '../icons';

const CACHE = 'matches_cache_v1';

export function applyPending(matches: Match[], pending: ResultOp[]): Match[] {
  return matches.map((m) => {
    const op = [...pending].reverse().find((o) => o.matchId === m.id);
    return op ? { ...m, home_score: op.homeScore, away_score: op.awayScore, status: op.status } : m;
  });
}

export default function MatchesScreen() {
  const { user } = useAuth();
  const { p } = useTheme();
  const nav = useNavigation<any>();
  const [matches, setMatches] = useState<Match[]>([]);
  const [pending, setPending] = useState<ResultOp[]>([]);
  const [offline, setOffline] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // Rezultat upisuje voditelj natjecanja (i vlasnik turnira) ili dodijeljeni sudac – poslužitelj to javlja po utakmici.
  // Starija spremljena lista (offline) nema to polje, pa se tada gleda globalna uloga.
  const canScore = (m: Match) => m.can_score ?? (user?.role === 'organizer' || (!!user && m.referee_id === user.id));
  // Kapetan i sudac vide svoje utakmice; organizator i obični korisnik cijelo natjecanje.
  const onlyMine = user?.role === 'captain' || user?.role === 'referee';

  useEffect(() => subscribePending(setPending), []);

  const load = useCallback(async () => {
    try {
      const m = await get<Match[]>(`/matches?mine=${onlyMine}`);
      setMatches(m); setOffline(false);
      await AsyncStorage.setItem(CACHE, JSON.stringify(m));
    } catch { // bez mreže: prikaži zadnje poznate utakmice da se rezultat može unositi i offline
      setOffline(true);
      const c = await AsyncStorage.getItem(CACHE);
      if (c) setMatches(JSON.parse(c));
    }
  }, [onlyMine]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const shown = applyPending(matches, pending)
    .sort((a, b) => Number(a.status === 'finished') - Number(b.status === 'finished'));

  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      {offline && <Banner kind="warn">Offline – prikazani su zadnji učitani podaci. Rezultate i dalje možeš unositi.</Banner>}
      {pending.length > 0 && <Banner kind="info" icon="clock">{pending.length} unos(a) čeka sinkronizaciju</Banner>}
      {shown.length === 0 && <Empty>Nema utakmica.</Empty>}
      {shown.map((m) => (
        <Pressable key={m.id} onPress={() => nav.navigate('Match', { matchId: m.id })}>
          <Card>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Muted>{m.league_name} · {m.round}. kolo</Muted>
              {m.status === 'live' && <T bold style={{ color: p.danger }}>● UŽIVO</T>}
              {m.status === 'finished' && <T bold style={{ color: p.ok }}>Završeno</T>}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <T bold style={{ flex: 1 }}>{m.home_name}</T>
              <T bold style={{ fontSize: 20 }}>{m.status === 'scheduled' ? 'vs' : `${m.home_score} : ${m.away_score}`}</T>
              <T bold style={{ flex: 1, textAlign: 'right' }}>{m.away_name}</T>
            </View>
            <Muted>{fmt(m.starts_at)} · {m.venue_name ?? 'teren nije određen'}</Muted>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Icon name="ball" size={16} color={p.accent} />
              <T style={{ color: p.accent }}>Dodirni za tijek utakmice i statistiku</T>
            </View>
            {canScore(m) && m.status !== 'finished' && !!m.home_team_id && !!m.away_team_id && (
              <Btn kind="ghost" title="Unos rezultata" onPress={() => nav.navigate('Result', { match: m })} />
            )}
          </Card>
        </Pressable>
      ))}
    </ScrollView>
  );
}
