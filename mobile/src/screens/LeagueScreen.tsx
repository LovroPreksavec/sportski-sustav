import { useCallback, useLayoutEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { get, type League, type Match, type Standing, type Team } from '../api';
import { useAuth } from '../auth';
import { useTheme } from '../theme';
import { Banner, Btn, Card, Chip, Empty, fmt, H1, Muted, T, s } from '../ui';
import { Icon } from '../icons';
import { fmtMoney, LEAGUE_STATUS } from './LeaguesScreen';

type Tab = 'table' | 'schedule' | 'teams';

interface LeagueDetail extends League { teams?: { id: string; name: string }[] }

/** Detalji lige: tablica, raspored, ekipe i prijava vlastite ekipe. */
export default function LeagueScreen({ route, navigation }: any) {
  const { p } = useTheme();
  const { user } = useAuth();
  const [league, setLeague] = useState<LeagueDetail>(route.params.league);
  const [tab, setTab] = useState<Tab>('table');
  const [standings, setStandings] = useState<Standing[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  useLayoutEffect(() => { navigation.setOptions({ title: league.name }); }, [navigation, league.name]);

  const load = useCallback(async () => {
    try {
      const [l, t, m, all] = await Promise.all([
        get<LeagueDetail>(`/leagues/${league.id}`),
        get<Standing[]>(`/leagues/${league.id}/standings`),
        get<Match[]>(`/leagues/${league.id}/matches`),
        get<Team[]>('/teams'),
      ]);
      setLeague(l); setStandings(t); setMatches(m); setTeams(all); setError('');
    } catch (e) { setError((e as Error).message); }
  }, [league.id]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const rounds = [...new Set(matches.map((m) => m.round))].sort((a, b) => a - b);
  const format = `${league.outfield_players}+${league.has_goalkeeper ? 1 : 0}`;
  const applicationsOpen = (league.match_count ?? 0) === 0 && league.status !== 'finished';
  const inLeague = (league.teams ?? []).map((t) => ({ ...t, full: teams.find((x) => x.id === t.id) }));

  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <View>
        <H1>{league.name}</H1>
        <Muted>{league.sport} · {LEAGUE_STATUS[league.status]} · format ekipe {format} · {league.rounds === 2 ? 'dvokružno' : 'jednokružno'}</Muted>
        <Muted>Bodovanje: pobjeda {league.points_win} · neriješeno {league.points_draw} · poraz {league.points_loss}</Muted>
        {league.fee_enabled && (
          <Muted>Kotizacija: {fmtMoney(league.fee_amount ?? 0, league.fee_currency)} po ekipi{league.fee_note ? ` – ${league.fee_note}` : ''}</Muted>
        )}
      </View>
      {!!error && <Banner kind="error">{error}</Banner>}

      {user?.role !== 'organizer' && (applicationsOpen
        ? <Btn title="Prijavi ekipu na ovo natjecanje" onPress={() => navigation.navigate('Apply', { league })} />
        : <Banner kind="info" icon="clock">Prijave su zatvorene – raspored je već određen.</Banner>)}

      <View style={s.wrap}>
        <Chip label="Tablica" active={tab === 'table'} onPress={() => setTab('table')} />
        <Chip label="Raspored" active={tab === 'schedule'} onPress={() => setTab('schedule')} />
        <Chip label={`Ekipe (${inLeague.length})`} active={tab === 'teams'} onPress={() => setTab('teams')} />
      </View>

      {tab === 'table' && (
        standings.length === 0 ? <Empty>Liga još nema ekipa.</Empty> : (
          <Card style={{ gap: 0 }}>
            <Row cells={['#', 'Ekipa', 'U', 'P-N-I', 'GR', 'B']} header />
            {standings.map((t, i) => (
              <Row key={t.teamId} cells={[
                String(i + 1), t.name, String(t.played), `${t.won}-${t.drawn}-${t.lost}`,
                (t.goalDiff > 0 ? '+' : '') + t.goalDiff, String(t.points),
              ]} />
            ))}
          </Card>
        )
      )}

      {tab === 'schedule' && (
        rounds.length === 0 ? <Empty>Raspored još nije objavljen.</Empty> : rounds.map((r) => (
          <View key={r} style={{ gap: 8 }}>
            <T bold>{r}. kolo</T>
            {matches.filter((m) => m.round === r).map((m) => (
              <Card key={m.id}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <T bold style={{ flex: 1 }}>{m.home_name}</T>
                  <T bold style={{ fontSize: 18 }}>{m.status === 'scheduled' ? 'vs' : `${m.home_score} : ${m.away_score}`}</T>
                  <T bold style={{ flex: 1, textAlign: 'right' }}>{m.away_name}</T>
                </View>
                <View style={s.row}>
                  <Icon name={m.venue_name ? 'pin' : 'clock'} size={14} color={p.muted} />
                  <Muted style={{ flexShrink: 1 }}>
                    {m.starts_at ? fmt(m.starts_at) : 'termin nije određen'}{m.venue_name ? ` · ${m.venue_name}` : ''}
                  </Muted>
                </View>
                {m.status === 'live' && <T bold style={{ color: p.danger }}>● UŽIVO</T>}
              </Card>
            ))}
          </View>
        ))
      )}

      {tab === 'teams' && (
        inLeague.length === 0 ? <Empty>Nijedna ekipa još nije u natjecanju.</Empty> : inLeague.map((t) => (
          <Pressable key={t.id} onPress={() => navigation.navigate('Team', { teamId: t.id, leagueId: league.id })}>
            <Card>
              <View style={s.row}>
                <View style={{ flex: 1 }}>
                  <T bold>{t.name}</T>
                  <Muted>{t.full?.player_count ?? 0} igrača · kapetan {t.full?.captain_name ?? '—'}</Muted>
                </View>
                <Icon name="arrowRight" size={18} color={p.muted} />
              </View>
            </Card>
          </Pressable>
        ))
      )}
    </ScrollView>
  );
}

/** Jedan redak tablice: uski stupci imaju fiksnu širinu, naziv ekipe uzima ostatak. */
function Row({ cells, header }: { cells: string[]; header?: boolean }) {
  const { p } = useTheme();
  const [rank, name, ...rest] = cells;
  const style = { color: header ? p.muted : p.text, fontWeight: header ? '600' : '400', fontSize: header ? 13 : 15 } as const;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8,
      borderTopWidth: header ? 0 : 1, borderTopColor: p.border }}>
      <T style={[style, { width: 20, textAlign: 'right' }]}>{rank}</T>
      <T style={[style, { flex: 1 }]} numberOfLines={1}>{name}</T>
      {rest.map((c, i) => (
        <T key={i} style={[style, { width: i === 1 ? 54 : 34, textAlign: 'center' },
          i === rest.length - 1 && !header && { fontWeight: '800' }]}>{c}</T>
      ))}
    </View>
  );
}
