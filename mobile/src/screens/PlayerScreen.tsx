import { useCallback, useLayoutEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { get, type PlayerSeason, type PlayerStats } from '../api';
import { useTheme } from '../theme';
import { Banner, Card, Empty, H1, Muted, T, s } from '../ui';
import { Icon } from '../icons';
import { POSITION_LABEL } from './TeamScreen';

/** Oznaka sezone: "2026/27" ako je upisana, inače godina. */
export const seasonLabel = (x: { season: number; seasonLabel?: string | null }) => x.seasonLabel ?? String(x.season);

/**
 * Učinak igrača kroz godine.
 *
 * Svako izdanje turnira je zasebno natjecanje sa svojom sezonom; izdanja istog ciklusa
 * prikazana su zajedno, pa se vidi kako je igrač igrao prošle, a kako ove godine.
 */
export default function PlayerScreen({ route, navigation }: any) {
  const playerId: string = route.params.playerId;
  const { p } = useTheme();
  const [d, setD] = useState<PlayerStats | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try { setD(await get<PlayerStats>(`/players/${playerId}/stats`)); setError(''); }
    catch (e) { setError((e as Error).message); }
  }, [playerId]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  useLayoutEffect(() => { if (d) navigation.setOptions({ title: d.player.name }); }, [navigation, d]);

  if (!d) {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}>
        {error ? <Banner kind="error">{error}</Banner> : <Empty>Učitavanje…</Empty>}
      </ScrollView>
    );
  }

  // Izdanja istog turnira idu zajedno; lige izvan ciklusa su posebna skupina.
  const groups = new Map<string, { name: string; rows: PlayerSeason[] }>();
  for (const x of d.seasons) {
    const key = x.seriesId ?? 'bez-ciklusa';
    if (!groups.has(key)) groups.set(key, { name: x.seriesName ?? 'Pojedinačna natjecanja', rows: [] });
    groups.get(key)!.rows.push(x);
  }

  const Stat = ({ icon, value, caption }: { icon?: 'ball' | 'assist'; value: number; caption: string }) => (
    <View style={{ alignItems: 'center', flex: 1, gap: 2 }}>
      {icon && <Icon name={icon} size={18} color={p.accent} />}
      <T bold style={{ fontSize: 26 }}>{value}</T>
      <Muted style={{ textAlign: 'center' }}>{caption}</Muted>
    </View>
  );

  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <View>
        <H1>{d.player.shirtNumber ? `${d.player.shirtNumber}. ` : ''}{d.player.name}</H1>
        <Pressable onPress={() => navigation.navigate('Team', { teamId: d.player.teamId })}>
          <Muted>{POSITION_LABEL[d.player.position]} · {d.player.teamName} ›</Muted>
        </Pressable>
      </View>
      {!!error && <Banner kind="error">{error}</Banner>}

      <Card>
        <View style={{ flexDirection: 'row' }}>
          <Stat icon="ball" value={d.totals.goals} caption="golova" />
          <Stat icon="assist" value={d.totals.assists} caption="asistencija" />
          <Stat value={d.totals.matches} caption="utakmica s učinkom" />
          <Stat value={d.totals.editions} caption="izdanja" />
        </View>
      </Card>

      {d.seasons.length === 0 && <Empty>Za ovog igrača još nije zabilježen nijedan gol ni asistencija.</Empty>}

      {[...groups.entries()].map(([key, g]) => (
        <View key={key} style={{ gap: 8 }}>
          <View style={s.row}><Icon name="trophy" size={16} color={p.muted} /><T bold>{g.name}</T></View>
          {g.rows.map((x) => (
            <Card key={x.leagueId}>
              <View style={s.row}>
                <View style={{ flex: 1 }}>
                  <T bold>{seasonLabel(x)}</T>
                  <Muted>{x.leagueName}</Muted>
                </View>
                <View style={s.row}>
                  <Icon name="ball" size={16} color={p.accent} /><T bold>{x.goals}</T>
                  <Icon name="assist" size={16} color={p.muted} /><T>{x.assists}</T>
                  <Muted>{x.matches} ut.</Muted>
                </View>
              </View>
            </Card>
          ))}
        </View>
      ))}

      <Muted>
        Svako izdanje turnira ima svoju sezonu, pa se prošlogodišnji turnir razlikuje od ovogodišnjeg.
        „Utakmica s učinkom" su one u kojima je igrač zabio ili asistirao.
      </Muted>
    </ScrollView>
  );
}
