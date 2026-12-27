import { useCallback, useLayoutEffect, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { api, get, post, type MatchEvents, type Player } from '../api';
import { useTheme } from '../theme';
import { Banner, Btn, Card, Chip, Empty, Field, Muted, Sheet, T, fmt, s } from '../ui';
import { Icon } from '../icons';
import { LiveTag, fmtMinute, hhmm, isLive, liveMinute, minuteInput, parseMinute, useNow } from '../clock';

type Tab = 'flow' | 'stats';

/** Kratko ime za uski gumb: "Marko Marić" -> "M. Marić". */
const short = (name: string) => {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(' ')}` : name;
};
const label = (p: Player) => `${p.shirtNumber ? `${p.shirtNumber}. ` : ''}${short(p.name)}`;

/**
 * Tijek utakmice: golovi sa strijelcem i (ako natjecanje to bilježi) asistencijom.
 *
 * Unosi ih organizator, obično uz teren, pa je izbor igrača na dodir. Rezultat se iz zapisa
 * preračuna sam. Svi ostali vide tijek i tablicu učinka po igraču.
 */
export default function MatchScreen({ route, navigation }: any) {
  const matchId: string = route.params.matchId;
  const { p } = useTheme();
  const [d, setD] = useState<MatchEvents | null>(null);
  const [tab, setTab] = useState<Tab>('flow');
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    try { setD(await get<MatchEvents>(`/matches/${matchId}/events`)); setError(''); }
    catch (e) { setError((e as Error).message); }
  }, [matchId]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  useLayoutEffect(() => {
    if (d) navigation.setOptions({ title: `${d.teams.home.name ?? '?'} – ${d.teams.away.name ?? '?'}` });
  }, [navigation, d]);

  async function run(fn: () => Promise<MatchEvents>) {
    setBusy(true);
    try { setD(await fn()); return true; }
    catch (e) { Alert.alert('Greška', (e as Error).message); return false; }
    finally { setBusy(false); }
  }

  function removeEvent(id: string, name: string) {
    Alert.alert('Obrisati zapis?', name, [
      { text: 'Odustani', style: 'cancel' },
      { text: 'Obriši', style: 'destructive', onPress: () => run(() => api<MatchEvents>('DELETE', `/matches/${matchId}/events/${id}`)) },
    ]);
  }

  if (!d) {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}>
        {error ? <Banner kind="error">{error}</Banner> : <Empty>Učitavanje…</Empty>}
      </ScrollView>
    );
  }

  const ev = d.score.fromEvents;
  const teamName = (id: string) => (id === d.teams.home.id ? d.teams.home.name : d.teams.away.name) ?? 'nepoznata ekipa';
  // Dok se u eliminaciji ne zna tko igra, nema se što ni bilježiti.
  const known = !!d.teams.home.id && !!d.teams.away.id;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <Card style={{ alignItems: 'center', gap: 2 }}>
        <Muted>{d.match.league_name} · {d.match.round}. kolo</Muted>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <T bold style={{ flex: 1, textAlign: 'right' }}>{d.teams.home.name ?? 'još se ne zna'}</T>
          <T bold style={{ fontSize: 34 }}>{ev.home} : {ev.away}</T>
          <T bold style={{ flex: 1 }}>{d.teams.away.name ?? 'još se ne zna'}</T>
        </View>
        <Muted>{fmt(d.match.starts_at)}{d.match.venue_name ? ` · ${d.match.venue_name}` : ''}</Muted>
        <LiveTag m={d.match} />
      </Card>

      {!!error && <Banner kind="error">{error}</Banner>}

      <MatchClock data={d} busy={busy} navigation={navigation}
        onAction={(fn) => run(async () => { await fn(); return get<MatchEvents>(`/matches/${matchId}/events`); })} />

      {!d.score.matches && (
        <>
          <Banner kind="warn">
            Upisani rezultat {d.score.recorded ? `${d.score.recorded.home}:${d.score.recorded.away}` : '—'} ne poklapa se
            sa zabilježenim golovima ({ev.home}:{ev.away}).
          </Banner>
          {d.canEdit && <Btn kind="ghost" title="Uskladi rezultat s tijekom" busy={busy}
            onPress={() => run(() => post<MatchEvents>(`/matches/${matchId}/events/apply-score`))} />}
        </>
      )}

      <View style={s.wrap}>
        <Chip label="Tijek" active={tab === 'flow'} onPress={() => setTab('flow')} />
        <Chip label="Statistika" active={tab === 'stats'} onPress={() => setTab('stats')} />
      </View>

      {tab === 'flow' ? (
        <>
          {/* Gumb je iznad popisa, da se do njega ne mora skrolati; obrazac se otvara u skočnom prozoru. */}
          {d.canEdit && known && <Btn title="+ Zabilježi gol" onPress={() => setAdding(true)} />}
          {d.canEdit && !known && <Muted>Ekipe se znaju tek kad prethodno kolo završi.</Muted>}
          {d.events.length === 0 && <Empty>Još nije zabilježen nijedan gol.</Empty>}
          {d.events.map((e) => (
            <Card key={e.id}>
              <View style={s.row}>
                <T bold style={{ width: 52, color: p.muted }}>{e.minute !== null ? fmtMinute(e.minute, e.addedMinute) : '—'}</T>
                <Icon name="ball" size={18} color={p.accent} />
                <View style={{ flex: 1 }}>
                  <T bold>{e.playerName ?? 'nepoznat strijelac'}{e.type === 'own_goal' ? ' (autogol)' : ''}</T>
                  <Muted>{teamName(e.teamId)}{e.assistName ? ` · asistencija: ${e.assistName}` : ''}</Muted>
                </View>
              </View>
              {d.canEdit && <Btn kind="ghost" title="Obriši zapis" onPress={() => removeEvent(e.id, e.playerName ?? 'gol')} />}
            </Card>
          ))}
          {!d.canEdit && <Muted>Tijek utakmice unosi organizator natjecanja.</Muted>}
        </>
      ) : (
        <>
          {d.stats.length === 0 && <Empty>Nema učinka za prikaz.</Empty>}
          {d.stats.map((x) => (
            <Pressable key={x.playerId} onPress={() => navigation.navigate('Player', { playerId: x.playerId })}>
              <Card>
                <View style={s.row}>
                  <View style={{ flex: 1 }}>
                    <T bold>{x.shirtNumber ? `${x.shirtNumber}. ` : ''}{x.playerName}</T>
                    <Muted>{teamName(x.teamId)}</Muted>
                  </View>
                  <View style={s.row}>
                    {x.goals > 0 && <><Icon name="ball" size={16} color={p.accent} /><T bold>{x.goals}</T></>}
                    {x.assists > 0 && <><Icon name="assist" size={16} color={p.muted} /><T>{x.assists}</T></>}
                    {x.ownGoals > 0 && <Muted>{x.ownGoals} ag</Muted>}
                    <Icon name="arrowRight" size={16} color={p.muted} />
                  </View>
                </View>
              </Card>
            </Pressable>
          ))}
          {d.stats.length > 0 && <Muted>Autogol se ne broji kao postignuti pogodak. Dodirni igrača za statistiku kroz godine.</Muted>}
        </>
      )}
      {d.canEdit && known && (
        <Sheet visible={adding} title="Zabilježi gol" onClose={() => setAdding(false)}
          subtitle={`${d.teams.home.name} ${ev.home} : ${ev.away} ${d.teams.away.name}`}>
          <GoalForm data={d} busy={busy} onCancel={() => setAdding(false)}
            onAdd={async (body) => { if (await run(() => post<MatchEvents>(`/matches/${matchId}/events`, body))) setAdding(false); }} />
        </Sheet>
      )}
    </ScrollView>
  );
}

const minutesBetween = (a: string, b: string) => Math.max(0, Math.round((+new Date(b) - +new Date(a)) / 60_000));

/** "18:05" -> današnji datum u to vrijeme (i kasnije danas – tada je to najavljeni početak); prazno -> sada. */
function parseTime(text: string): Date | null {
  const t = text.trim();
  if (!t) return new Date();
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(t);
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  const d = new Date();
  d.setHours(+m[1], +m[2], 0, 0);
  return d;
}

/**
 * Sat utakmice za voditelja natjecanja i dodijeljenog suca: najava ili početak, kraj prvog i početak
 * drugog poluvremena, kraj utakmice. Kraj se ne zna unaprijed (nadoknada): stisne se kad sudac odsvira kraj.
 */
function MatchClock({ data, busy, navigation, onAction }: {
  data: MatchEvents; busy: boolean; navigation: any; onAction: (fn: () => Promise<unknown>) => Promise<boolean>;
}) {
  const { p } = useTheme();
  /** Ručno upisano vrijeme za sljedeći korak (prazno = sada). */
  const [time, setTime] = useState('');
  const now = useNow();
  const m = data.match;
  const known = !!m.home_team_id && !!m.away_team_id;
  const score = data.score.recorded ?? data.score.fromEvents;
  const live = isLive(m, now);
  const minute = liveMinute(m, now);
  const announced = m.status === 'scheduled' && !!m.kickoff_at && !live;

  if (m.status === 'finished') {
    return m.kickoff_at && m.finished_at
      ? <Muted>Odigrano {hhmm(m.kickoff_at)} – {hhmm(m.finished_at)} ({minutesBetween(m.kickoff_at, m.finished_at)} min)
          {m.halftime_at ? ` · poluvrijeme ${hhmm(m.halftime_at)}${m.second_half_at ? `–${hhmm(m.second_half_at)}` : ''}` : ''}</Muted>
      : null;
  }

  const clock = live && m.kickoff_at ? (
    <View style={[s.row, { flexWrap: 'wrap' }]}>
      <T bold style={{ color: p.danger }}>● UŽIVO</T>
      <T bold style={{ fontSize: 24 }}>{minute === 'halftime' ? 'Poluvrijeme' : minute ? fmtMinute(minute.minute, minute.added) : ''}</T>
      <Muted>počela u {hhmm(m.kickoff_at)}{m.halftime_at ? ` · 1. pol. do ${hhmm(m.halftime_at)}` : ''}{m.second_half_at ? ` · 2. od ${hhmm(m.second_half_at)}` : ''}</Muted>
    </View>
  ) : null;

  if (!data.canScore) {
    if (announced) return <Banner kind="info" icon="clock">Početak utakmice u {hhmm(m.kickoff_at!)}</Banner>;
    return clock;
  }
  if (!known) return null;

  async function step(path: string) {
    const at = parseTime(time);
    if (!at) { Alert.alert('Neispravno vrijeme', 'Upiši vrijeme kao 18:05 ili ostavi prazno za „sada".'); return; }
    if (await onAction(() => post(`/matches/${m.id}/${path}`, time.trim() ? { at: at.toISOString() } : {}))) setTime('');
  }
  function finish() {
    Alert.alert('Završiti utakmicu?',
      `${m.home_name} ${score.home} : ${score.away} ${m.away_name}\nKonačan rezultat ulazi u tablicu, a kraj (s nadoknadom) je ovaj trenutak.`, [
        { text: 'Odustani', style: 'cancel' },
        { text: 'Završi', onPress: () => { void onAction(() => post(`/matches/${m.id}/finish`, {})); } },
      ]);
  }
  const typed = parseTime(time);
  const ahead = !!time.trim() && !!typed && typed.getTime() > now + 60_000;
  const timeField = (label: string) => (
    <Field label={label} value={time} onChangeText={setTime} placeholder="npr. 18:05" keyboardType="numbers-and-punctuation" maxLength={5} />
  );
  const half = m.second_half_at ? 2 : m.halftime_at ? 0 : 1;   // 0 = stanka na poluvremenu

  return (
    <Card>
      {!live || !m.kickoff_at ? (
        <>
          <T bold>Početak utakmice</T>
          {announced && <Banner kind="info" icon="clock">Najavljeni početak u {hhmm(m.kickoff_at!)} – svi ga vide, a utakmica tada sama ide uživo.</Banner>}
          {timeField(announced ? 'Promijeni početak (prazno = sada)' : 'Vrijeme početka (prazno = sada)')}
          <Btn title={!time.trim() ? 'Utakmica počinje sada' : ahead ? `Najavi početak u ${time.trim()}` : `Upiši početak u ${time.trim()}`}
            busy={busy} onPress={() => step('start')} />
        </>
      ) : (
        <>
          {clock}
          {half !== 2 && (
            <>
              {timeField('Vrijeme (prazno = sada)')}
              {half === 1
                ? <Btn title="Kraj 1. poluvremena" busy={busy} onPress={() => step('halftime')} />
                : <Btn title="Početak 2. poluvremena" busy={busy} onPress={() => step('second-half')} />}
            </>
          )}
        </>
      )}
      {m.status === 'live' && (
        <Btn title={`Završi utakmicu (${score.home} : ${score.away})`} kind={half === 2 || !m.kickoff_at ? 'primary' : 'ghost'} busy={busy} onPress={finish} />
      )}
      <Btn kind="ghost" title="Unos rezultata (brojač, radi i offline)" onPress={() => navigation.navigate('Result', { match: m })} />
      <Muted>
        Minuta se računa iz početka i poluvremena (nakon isteka poluvremena broji se nadoknada, npr. 45+2). Kraj se ne
        upisuje unaprijed – stisni „Završi utakmicu" kad sudac odsvira kraj
        {m.match_minutes ? `, a teren se do tada drži ${m.match_minutes} min od zakazanog početka` : ''}.
      </Muted>
    </Card>
  );
}

/** Unos jednog gola na dodir: ekipa → strijelac → (asistent) → minuta. */
function GoalForm({ data, busy, onAdd, onCancel }: {
  data: MatchEvents; busy: boolean; onAdd: (body: Record<string, unknown>) => void; onCancel: () => void;
}) {
  // Obrazac se prikazuje tek kad se obje ekipe znaju (u eliminaciji par ovisi o ranijem kolu).
  type Known = { id: string; name: string; players: Player[] };
  const home = data.teams.home as Known;
  const away = data.teams.away as Known;
  const [teamId, setTeamId] = useState(home.id);
  const [own, setOwn] = useState(false);
  const [playerId, setPlayerId] = useState('');
  const [assistId, setAssistId] = useState('');
  // Minuta se predloži iz sata utakmice (npr. 45+2), a može se prepraviti.
  const nowMinute = () => minuteInput(liveMinute(data.match));
  const [minute, setMinute] = useState(nowMinute);

  const side = (id: string) => (id === home.id ? home : away);
  const other = teamId === home.id ? away : home;
  // Kod autogola strijelac dolazi iz protivničke ekipe, a asistencije nema.
  const scorers = (own ? other : side(teamId)).players;
  const assists = side(teamId).players.filter((x) => x.id !== playerId);

  const pickTeam = (id: string) => { setTeamId(id); setPlayerId(''); setAssistId(''); };

  return (
    <>
      <Muted>Gol za</Muted>
      <View style={s.wrap}>
        {[home, away].map((t) => (
          <Chip key={t.id} label={t.name} active={teamId === t.id} onPress={() => pickTeam(t.id)} />
        ))}
        <Chip label="Autogol" active={own} onPress={() => { setOwn(!own); setPlayerId(''); setAssistId(''); }} />
      </View>

      <Muted>Strijelac{own ? ` (${other.name})` : ''}</Muted>
      <View style={s.wrap}>
        {scorers.map((x) => <Chip key={x.id} label={label(x)} active={playerId === x.id}
          onPress={() => { setPlayerId(x.id); if (assistId === x.id) setAssistId(''); }} />)}
        <Chip label="Nepoznat" active={!playerId} onPress={() => setPlayerId('')} />
      </View>

      {data.trackAssists && !own && (
        <>
          <Muted>Asistencija</Muted>
          <View style={s.wrap}>
            {assists.map((x) => <Chip key={x.id} label={label(x)} active={assistId === x.id} onPress={() => setAssistId(x.id)} />)}
            <Chip label="Bez asistencije" active={!assistId} onPress={() => setAssistId('')} />
          </View>
        </>
      )}

      <Field label="Minuta (neobavezno, nadoknada kao 45+2)" value={minute} onChangeText={setMinute}
        keyboardType="numbers-and-punctuation" placeholder="npr. 23 ili 45+2" maxLength={6} />
      {isLive(data.match) && <Chip label="Trenutna minuta" onPress={() => setMinute(nowMinute())} />}
      <Btn title="Dodaj gol" busy={busy} onPress={() => {
        const min = parseMinute(minute);
        if (min === undefined) { Alert.alert('Neispravna minuta', 'Upiši broj (23) ili minutu s nadoknadom (45+2, najviše +30).'); return; }
        onAdd({
          teamId, type: own ? 'own_goal' : 'goal',
          playerId: playerId || null,
          assistPlayerId: own ? null : assistId || null,
          minute: min?.minute ?? null,
          addedMinute: min?.addedMinute ?? null,
        });
      }} />
      <Btn kind="ghost" title="Odustani" onPress={onCancel} />
    </>
  );
}
