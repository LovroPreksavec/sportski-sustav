import { useCallback, useLayoutEffect, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import {
  get, post, put,
  type BracketMatch, type BracketView, type League, type LeagueScorers, type Match, type Standing, type Team,
} from '../api';
import { useTheme } from '../theme';
import { LiveTag } from '../clock';
import { Banner, Btn, Card, Chip, Empty, Field, fmt, H1, Muted, Sheet, T, s } from '../ui';
import { Icon } from '../icons';
import { About, Cover } from '../richtext';
import { FORMAT_LABEL, fmtMoney, LEAGUE_STATUS, VISIBILITY_LABEL } from './LeaguesScreen';

type Tab = 'about' | 'table' | 'bracket' | 'schedule' | 'scorers' | 'teams';
/** Ime ekipe koja se u eliminaciji još ne zna: umjesto imena stoji odakle stiže. */
const sideName = (name: string | null, seed: number | null, role: string | null) =>
  name ?? (seed ? `${seed}. s tablice` : role === 'loser' ? 'gubitnik ranije utakmice' : 'pobjednik ranije utakmice');
/** Imena strijelaca po utakmici (matchId -> ekipe), za prikaz uz rezultat. */
type MatchScorers = Record<string, { home: string[]; away: string[] }>;

interface LeagueDetail extends League { teams?: { id: string; name: string }[] }

/** Detalji lige: tablica, raspored, ekipe i prijava vlastite ekipe. */
export default function LeagueScreen({ route, navigation }: any) {
  const { p } = useTheme();
  const [league, setLeague] = useState<LeagueDetail>(route.params.league);
  // Bez odabira: O turniru (ako stranica ima sadržaj), inače tablica ili ždrijeb.
  const [picked, setTab] = useState<Tab | null>(null);
  const [standings, setStandings] = useState<Standing[]>([]);
  const [matches, setMatches] = useState<Match[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [scorers, setScorers] = useState<MatchScorers>({});
  const [top, setTop] = useState<LeagueScorers | null>(null);
  const [bracket, setBracket] = useState<BracketView | null>(null);
  const [pens, setPens] = useState<BracketMatch | null>(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  useLayoutEffect(() => { navigation.setOptions({ title: league.name }); }, [navigation, league.name]);

  const load = useCallback(async () => {
    try {
      const [l, t, m, all, sc, best, br] = await Promise.all([
        get<LeagueDetail>(`/leagues/${league.id}`),
        get<Standing[]>(`/leagues/${league.id}/standings`),
        get<Match[]>(`/leagues/${league.id}/matches`),
        // Popis svih ekipa vidi samo onaj tko vodi natjecanje; ostalima su dovoljne ekipe turnira.
        get<Team[]>('/teams').catch(() => [] as Team[]),
        get<MatchScorers>(`/leagues/${league.id}/events`),
        get<LeagueScorers>(`/leagues/${league.id}/scorers`),
        get<BracketView>(`/leagues/${league.id}/bracket`),
      ]);
      setLeague(l); setStandings(t); setMatches(m); setTeams(all); setScorers(sc); setTop(best);
      setBracket(br); setError('');
    } catch (e) { setError((e as Error).message); }
  }, [league.id]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const rounds = [...new Set(matches.map((m) => m.round))].sort((a, b) => a - b);
  const format = `${league.outfield_players}+${league.has_goalkeeper ? 1 : 0}`;
  const applicationsOpen = (league.match_count ?? 0) === 0 && league.status !== 'finished';
  const inLeague = (league.teams ?? []).map((t) => ({ ...t, full: teams.find((x) => x.id === t.id) }));
  // Turnir vodi njegov vlasnik; globalni organizator vodi sve.
  const manage = !!league.can_manage;
  const hasBracket = league.format !== 'league';
  const hasPage = !!(league.page_md?.trim() || league.location_name || league.cover_image_id);
  const tab: Tab = picked ?? (hasPage ? 'about' : league.format === 'knockout' ? 'bracket' : 'table');
  /** Naziv kola: ligaška faza ima broj, eliminacija ime (Polufinale, Finale…). */
  const roundTitle = (r: number) => {
    const labels = [...new Set(matches.filter((m) => m.round === r).map((m) => m.label).filter(Boolean))];
    return labels.length ? labels.join(' i ') : `${r}. kolo`;
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <Cover id={league.cover_image_id} />
      <View>
        <H1>{league.name}</H1>
        <Muted>{league.sport} · sezona {league.season_label ?? league.season} · {LEAGUE_STATUS[league.status]} · format ekipe {format}</Muted>
        <Muted>
          {FORMAT_LABEL[league.format]}
          {league.visibility !== 'public' ? ` · ${VISIBILITY_LABEL[league.visibility]}` : ''}
          {league.owner_name ? ` · vodi ${league.owner_name}${manage ? ' (vi)' : ''}` : ''}
        </Muted>
        {league.format !== 'knockout' && (
          <Muted>Bodovanje: pobjeda {league.points_win} · neriješeno {league.points_draw} · poraz {league.points_loss}</Muted>
        )}
        {league.fee_enabled && (
          <Muted>Kotizacija: {fmtMoney(league.fee_amount ?? 0, league.fee_currency)} po ekipi{league.fee_note ? ` – ${league.fee_note}` : ''}</Muted>
        )}
      </View>

      {(league.editions?.length ?? 0) > 1 && (
        <View style={{ gap: 6 }}>
          <Muted>{league.series_name} – izdanja kroz godine</Muted>
          <View style={s.wrap}>
            {league.editions!.map((e) => (
              <Chip key={e.id} label={e.season_label ?? String(e.season)} active={e.id === league.id}
                onPress={() => e.id !== league.id && navigation.push('League', { league: { ...league, ...e } })} />
            ))}
          </View>
        </View>
      )}
      {!!error && <Banner kind="error">{error}</Banner>}

      {manage && <ManageCard league={league} onChange={load} />}

      {!manage && (league.my_application
        // Na isto natjecanje se šalje samo jedna prijava – umjesto gumba stoji njezino stanje.
        ? (league.my_application.status === 'approved'
          ? <Banner kind="ok" icon="checkCircle">Prijava ekipe {league.my_application.team_name} je prihvaćena.</Banner>
          : <Banner kind="info" icon="clock">Prijava ekipe {league.my_application.team_name} čeka odluku organizatora.</Banner>)
        : !applicationsOpen
          ? <Banner kind="info" icon="clock">Prijave su zatvorene – raspored je već određen.</Banner>
          : league.can_apply === false
            ? <Banner kind="warn">Iskorišteni su svi pokušaji prijave na ovo natjecanje. Za novi se javi organizatoru.</Banner>
            : <Btn title="Prijavi ekipu na ovo natjecanje" onPress={() => navigation.navigate('Apply', { league })} />)}

      <View style={s.wrap}>
        {hasPage && <Chip label="O turniru" active={tab === 'about'} onPress={() => setTab('about')} />}
        {league.format !== 'knockout' && <Chip label="Tablica" active={tab === 'table'} onPress={() => setTab('table')} />}
        {hasBracket && <Chip label="Ždrijeb" active={tab === 'bracket'} onPress={() => setTab('bracket')} />}
        <Chip label="Raspored" active={tab === 'schedule'} onPress={() => setTab('schedule')} />
        <Chip label="Strijelci" active={tab === 'scorers'} onPress={() => setTab('scorers')} />
        <Chip label={`Ekipe (${inLeague.length})`} active={tab === 'teams'} onPress={() => setTab('teams')} />
      </View>

      {tab === 'about' && (
        <About page={league} navigation={navigation}
          emptyHint={manage ? 'Stranica je prazna. Opis, slike i lokaciju dodaješ na webu (Lige → turnir → Uredi stranicu).' : 'Organizator još nije dodao opis.'} />
      )}

      {tab === 'table' && league.format !== 'knockout' && (
        standings.length === 0 ? <Empty>Natjecanje još nema ekipa.</Empty> : (
          <Card style={{ gap: 0 }}>
            <Row cells={['#', 'Ekipa', 'U', 'P-N-I', 'GR', 'B']} header />
            {standings.map((t, i) => (
              <Row key={t.teamId} cells={[
                String(i + 1),
                // U kombiniranom formatu prvih nekoliko ekipa prelazi u eliminaciju.
                league.format === 'hybrid' && i < (league.knockout_teams ?? 0) ? `${t.name} ✓` : t.name,
                String(t.played), `${t.won}-${t.drawn}-${t.lost}`,
                (t.goalDiff > 0 ? '+' : '') + t.goalDiff, String(t.points),
              ]} />
            ))}
          </Card>
        )
      )}

      {tab === 'bracket' && (
        !bracket?.rounds.length ? <Empty>Ždrijeb još nije izvučen.</Empty> : (
          <View style={{ gap: 12 }}>
            {!!bracket.champion && (
              <Card>
                <View style={s.row}>
                  <Icon name="trophy" size={22} color={p.accent} />
                  <View style={{ flex: 1 }}>
                    <Muted>Pobjednik turnira</Muted>
                    <T bold style={{ fontSize: 18 }}>{bracket.champion.name}</T>
                    {!!bracket.thirdPlaceTeam && <Muted>3. mjesto: {bracket.thirdPlaceTeam.name}</Muted>}
                  </View>
                </View>
              </Card>
            )}
            {bracket.rounds.map((r) => (
              <View key={r.bracketRound} style={{ gap: 8 }}>
                <T bold>{r.label}</T>
                {r.matches.map((m) => (
                  <BracketCard key={m.id} m={m} manage={manage} navigation={navigation} onPens={setPens} />
                ))}
              </View>
            ))}
            {!!bracket.thirdPlace && (
              <View style={{ gap: 8 }}>
                <T bold>Za 3. mjesto</T>
                <BracketCard m={bracket.thirdPlace} manage={manage} navigation={navigation} onPens={setPens} />
              </View>
            )}
          </View>
        )
      )}

      <Sheet visible={!!pens} title="Jedanaesterci" subtitle={pens ? `${pens.homeName} – ${pens.awayName}` : undefined} onClose={() => setPens(null)}>
        {!!pens && <PenaltiesForm m={pens} onClose={() => setPens(null)} onSaved={() => { setPens(null); void load(); }} />}
      </Sheet>

      {tab === 'schedule' && (
        rounds.length === 0 ? <Empty>Raspored još nije objavljen.</Empty> : rounds.map((r) => (
          <View key={r} style={{ gap: 8 }}>
            <T bold>{roundTitle(r)}</T>
            {matches.filter((m) => m.round === r).map((m) => {
              const sc = scorers[m.id];
              return (
                <Pressable key={m.id} onPress={() => navigation.navigate('Match', { matchId: m.id })}>
                  <Card>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <T bold style={{ flex: 1 }}>{sideName(m.home_name, m.home_seed ?? null, m.home_source_role ?? null)}</T>
                      <T bold style={{ fontSize: 18 }}>{m.status === 'scheduled' ? 'vs' : `${m.home_score} : ${m.away_score}`}</T>
                      <T bold style={{ flex: 1, textAlign: 'right' }}>{sideName(m.away_name, m.away_seed ?? null, m.away_source_role ?? null)}</T>
                    </View>
                    <View style={s.row}>
                      <Icon name={m.venue_name ? 'pin' : 'clock'} size={14} color={p.muted} />
                      <Muted style={{ flexShrink: 1 }}>
                        {m.starts_at ? fmt(m.starts_at) : 'termin nije određen'}{m.venue_name ? ` · ${m.venue_name}` : ''}
                      </Muted>
                    </View>
                    {sc && (sc.home.length > 0 || sc.away.length > 0) && (
                      <View style={s.row}>
                        <Icon name="ball" size={14} color={p.accent} />
                        <Muted style={{ flexShrink: 1 }}>{[sc.home.join(', '), sc.away.join(', ')].filter(Boolean).join(' · ')}</Muted>
                      </View>
                    )}
                    {m.home_pens != null && <Muted>Jedanaesterci: {m.home_pens} : {m.away_pens}</Muted>}
                    <LiveTag m={m} />
                  </Card>
                </Pressable>
              );
            })}
          </View>
        ))
      )}

      {tab === 'scorers' && (
        !top?.rows.length ? <Empty>Još nije zabilježen nijedan gol.</Empty> : top.rows.map((r, i) => (
          <Pressable key={r.playerId} onPress={() => navigation.navigate('Player', { playerId: r.playerId })}>
            <Card>
              <View style={s.row}>
                <T bold style={{ width: 24, color: p.muted }}>{i + 1}.</T>
                <View style={{ flex: 1 }}>
                  <T bold>{r.shirtNumber ? `${r.shirtNumber}. ` : ''}{r.playerName}</T>
                  <Muted>{r.teamName ?? '—'} · {r.matches} utakmica s učinkom</Muted>
                </View>
                <View style={s.row}>
                  <Icon name="ball" size={16} color={p.accent} /><T bold>{r.goals}</T>
                  {top.trackAssists && <><Icon name="assist" size={16} color={p.muted} /><T>{r.assists}</T></>}
                </View>
              </View>
            </Card>
          </Pressable>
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

/** Jedna utakmica u ždrijebu. Otvara se kao i svaka druga (tijek, statistika, rezultat). */
function BracketCard({ m, manage, navigation, onPens }: {
  m: BracketMatch; manage: boolean; navigation: any; onPens: (m: BracketMatch) => void;
}) {
  const { p } = useTheme();
  const side = (which: 'home' | 'away') => sideName(
    which === 'home' ? m.homeName : m.awayName,
    which === 'home' ? m.homeSeed : m.awaySeed,
    which === 'home' ? m.homeSourceRole : m.awaySourceRole);
  const won = (which: 'home' | 'away') => !!m.winnerTeamId && m.winnerTeamId === (which === 'home' ? m.homeTeamId : m.awayTeamId);

  return (
    <Pressable onPress={() => navigation.navigate('Match', { matchId: m.id })}>
      <Card style={m.needsWinner ? { borderColor: p.danger } : undefined}>
        {(['home', 'away'] as const).map((which) => (
          <View key={which} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <T bold={won(which)} style={{ flex: 1 }} numberOfLines={1}>{side(which)}</T>
            <T bold={won(which)}>
              {(which === 'home' ? m.homeScore : m.awayScore) ?? '–'}
              {(which === 'home' ? m.homePens : m.awayPens) !== null
                ? ` (${which === 'home' ? m.homePens : m.awayPens})` : ''}
            </T>
          </View>
        ))}
        <View style={s.row}>
          <Icon name={m.venueName ? 'pin' : 'clock'} size={14} color={p.muted} />
          <Muted style={{ flexShrink: 1 }}>
            {m.startsAt ? fmt(m.startsAt) : 'termin nije određen'}{m.venueName ? ` · ${m.venueName}` : ''}
          </Muted>
        </View>
        {m.needsWinner && (
          <View style={{ gap: 6 }}>
            <Banner kind="warn" icon="trophy">Neriješeno – odlučuju jedanaesterci.</Banner>
            {manage && <Btn title="Upiši jedanaesterce" kind="ghost" onPress={() => onPens(m)} />}
          </View>
        )}
      </Card>
    </Pressable>
  );
}

/** Jedanaesterci: bez njih neriješena utakmica eliminacije nema pobjednika. */
function PenaltiesForm({ m, onClose, onSaved }: { m: BracketMatch; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ home: String(m.homePens ?? 0), away: String(m.awayPens ?? 0) });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const same = Number(f.home) === Number(f.away);

  async function save() {
    setBusy(true); setError('');
    try { await put(`/matches/${m.id}/penalties`, { homePens: Number(f.home), awayPens: Number(f.away) }); onSaved(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return (
    <>
      <Muted>Pobjednik odmah prelazi u sljedeće kolo.</Muted>
      <Field label={m.homeName ?? 'Domaćin'} value={f.home} keyboardType="number-pad" onChangeText={(home) => setF({ ...f, home })} />
      <Field label={m.awayName ?? 'Gost'} value={f.away} keyboardType="number-pad" onChangeText={(away) => setF({ ...f, away })} />
      {same && <Banner kind="warn" icon="trophy">Jedanaesterci ne mogu završiti neriješeno.</Banner>}
      {!!error && <Banner kind="error">{error}</Banner>}
      <View style={s.row}>
        <Btn title="Spremi" onPress={save} busy={busy} disabled={same} style={{ flex: 1 }} />
        <Btn title="Odustani" kind="ghost" onPress={onClose} />
      </View>
    </>
  );
}

/**
 * Vođenje vlastitog turnira s mobitela: dodavanje ekipa, izvlačenje ždrijeba
 * i popunjavanje eliminacije iz tablice.
 */
function ManageCard({ league, onChange }: { league: League; onChange: () => Promise<void> }) {
  const [name, setName] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const locked = (league.match_count ?? 0) > 0;

  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setError(''); setMsg('');
    try { setMsg(await fn()); await onChange(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };

  const addTeam = () => run(async () => {
    await post(`/leagues/${league.id}/teams`, { name: name.trim() });
    const added = name.trim();
    setName('');
    return `Ekipa „${added}" je dodana.`;
  });

  const generate = () => new Promise<void>((resolve) => {
    Alert.alert(
      league.format === 'knockout' ? 'Izvuci ždrijeb?' : 'Generirati raspored?',
      'Nakon toga se ekipe i način igranja više ne mijenjaju dok ne poništite raspored.',
      [
        { text: 'Odustani', style: 'cancel', onPress: () => resolve() },
        {
          text: 'Nastavi',
          onPress: () => {
            void run(async () => {
              const r = await post<{ matches: number; leagueMatches: number; knockoutMatches: number }>(`/leagues/${league.id}/generate`);
              return r.knockoutMatches
                ? `Generirano ${r.matches} utakmica: ${r.leagueMatches} u ligaškoj fazi, ${r.knockoutMatches} u eliminaciji.`
                : `Generirano ${r.matches} utakmica.`;
            }).then(resolve);
          },
        },
      ]);
  });

  const seed = () => run(async () => {
    const r = await post<{ filled: number }>(`/leagues/${league.id}/seed-knockout`);
    return r.filled ? `Eliminacija je popunjena (${r.filled} utakmica).` : 'Nema što popuniti.';
  });

  return (
    <Card style={{ gap: 10 }}>
      <T bold>Vodite ovaj turnir</T>
      {locked ? (
        <Muted>Raspored je generiran. Rezultate i tijek utakmica unosite otvaranjem utakmice.</Muted>
      ) : (
        <>
          <Muted>Dodajte ekipe, pa izvucite raspored. Ekipe se mogu i same prijaviti.</Muted>
          <Field label="Nova ekipa" value={name} onChangeText={setName} placeholder="npr. Kvart A" />
          <Btn title="Dodaj ekipu" kind="ghost" onPress={addTeam} busy={busy} disabled={name.trim().length < 2} />
          <Btn title={league.format === 'knockout' ? 'Izvuci ždrijeb' : 'Generiraj raspored'}
            onPress={generate} busy={busy} disabled={(league.team_count ?? 0) < 2} />
        </>
      )}
      {league.format === 'hybrid' && locked && (
        <Btn title="Popuni eliminaciju iz tablice" kind="ghost" onPress={seed} busy={busy} />
      )}
      {!!msg && <Banner kind="ok" icon="checkCircle">{msg}</Banner>}
      {!!error && <Banner kind="error">{error}</Banner>}
    </Card>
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
