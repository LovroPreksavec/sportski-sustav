import { useCallback, useLayoutEffect, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { del, get, post, put, type Formation, type Player, type Position, type TeamDetail } from '../api';
import { useTheme } from '../theme';
import { Banner, Btn, Card, Chip, Empty, Field, H1, Muted, T, s } from '../ui';
import { Icon } from '../icons';

export const POSITION_LABEL: Record<Position, string> = { GK: 'Vratar', DEF: 'Obrana', MID: 'Vezni red', FWD: 'Napad' };
export const POSITION_SHORT: Record<Position, string> = { GK: 'VR', DEF: 'OBR', MID: 'VEZ', FWD: 'NAP' };
const POSITIONS: Position[] = ['GK', 'DEF', 'MID', 'FWD'];

/** Prikaz ekipe: formacija prema formatu natjecanja i sastav (kapetan ga i mijenja). */
export default function TeamScreen({ route, navigation }: any) {
  const teamId: string = route.params.teamId;
  const { p } = useTheme();
  const [team, setTeam] = useState<TeamDetail | null>(null);
  const [leagueId, setLeagueId] = useState<string>(route.params.leagueId ?? '');
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [pos, setPos] = useState<Position>('MID');
  const [shirt, setShirt] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setTeam(await get<TeamDetail>(`/teams/${teamId}${leagueId ? `?leagueId=${leagueId}` : ''}`)); setError(''); }
    catch (e) { setError((e as Error).message); }
  }, [teamId, leagueId]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  useLayoutEffect(() => { if (team) navigation.setOptions({ title: team.name }); }, [navigation, team]);

  async function change(player: Player, body: Partial<{ position: Position; starter: boolean }>) {
    setBusy(true);
    try { await put(`/teams/${teamId}/lineup`, { players: [{ id: player.id, ...body }] }); await load(); }
    catch (e) { Alert.alert('Greška', (e as Error).message); }
    finally { setBusy(false); }
  }

  async function addPlayer() {
    setBusy(true);
    try {
      await post(`/teams/${teamId}/players`, {
        name: name.trim(), position: pos, starter: true, shirtNumber: shirt ? Number(shirt) : null,
      });
      setName(''); setShirt(''); setPos('MID'); setAdding(false); await load();
    } catch (e) { Alert.alert('Greška', (e as Error).message); }
    finally { setBusy(false); }
  }

  function removePlayer(player: Player) {
    Alert.alert('Ukloniti igrača?', player.name, [
      { text: 'Odustani', style: 'cancel' },
      { text: 'Ukloni', style: 'destructive', onPress: async () => {
        try { await del(`/teams/${teamId}/players/${player.id}`); await load(); }
        catch (e) { Alert.alert('Greška', (e as Error).message); }
      } },
    ]);
  }

  if (!team) {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}>
        {error ? <Banner kind="error">{error}</Banner> : <Empty>Učitavanje…</Empty>}
      </ScrollView>
    );
  }

  const f = team.formation;
  const starters = team.players.filter((x) => x.starter);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <View>
        <H1>{team.name}</H1>
        <Muted>Kapetan: {team.captain_name ?? 'nije određen'} · {team.players.length} igrača</Muted>
      </View>
      {!!error && <Banner kind="error">{error}</Banner>}

      {team.leagues.length > 1 && (
        <View style={s.wrap}>
          {team.leagues.map((l) => (
            <Chip key={l.id} label={`${l.name} (${l.outfield_players}+${l.has_goalkeeper ? 1 : 0})`}
              active={l.id === team.league?.id} onPress={() => setLeagueId(l.id)} />
          ))}
        </View>
      )}

      <Card style={{ alignItems: 'center', gap: 2 }}>
        <Muted>Formacija{team.league ? ` · ${team.league.name}` : ''}</Muted>
        <T bold style={{ fontSize: 40, letterSpacing: 1 }}>{f.label || '—'}</T>
        <Muted>Format {f.format} · u prvoj postavi {starters.length}</Muted>
      </Card>
      {f.valid
        ? <Banner kind="ok" icon="checkCircle">Prva postava odgovara formatu {f.format}.</Banner>
        : f.problems.map((pr, i) => <Banner key={i} kind="warn">{pr}</Banner>)}

      <Pitch players={team.players} formation={f} />

      <T bold>Sastav</T>
      {team.players.length === 0 && <Empty>Sastav je prazan.</Empty>}
      {team.players.map((pl) => (
        <Card key={pl.id}>
          <Pressable onPress={() => navigation.navigate('Player', { playerId: pl.id })}
            accessibilityRole="button" accessibilityLabel={`Statistika – ${pl.name}`}>
            <View style={s.row}>
              <View style={{ flex: 1 }}>
                <T bold>{pl.shirtNumber ? `${pl.shirtNumber}. ` : ''}{pl.name}</T>
                <Muted>{POSITION_LABEL[pl.position]} · {pl.starter ? 'prva postava' : 'klupa'}</Muted>
              </View>
              <Icon name="chart" size={18} color={p.muted} />
            </View>
          </Pressable>
          {team.canManage && (
            <>
              <View style={s.wrap}>
                {POSITIONS.map((x) => (
                  <Chip key={x} label={POSITION_SHORT[x]} active={pl.position === x} onPress={() => change(pl, { position: x })} />
                ))}
                <Chip label={pl.starter ? 'U postavi' : 'Na klupi'} active={pl.starter} onPress={() => change(pl, { starter: !pl.starter })} />
              </View>
              <Btn kind="ghost" title="Ukloni igrača" onPress={() => removePlayer(pl)} />
            </>
          )}
        </Card>
      ))}

      {team.canManage && (adding ? (
        <Card>
          <T bold>Novi igrač</T>
          <Field label="Ime i prezime" value={name} onChangeText={setName} />
          <Field label="Broj na dresu (neobavezno)" value={shirt} onChangeText={setShirt} keyboardType="number-pad" />
          <T bold>Pozicija</T>
          <View style={s.wrap}>{POSITIONS.map((x) => <Chip key={x} label={POSITION_LABEL[x]} active={pos === x} onPress={() => setPos(x)} />)}</View>
          <Btn title="Dodaj u sastav" onPress={addPlayer} busy={busy} disabled={name.trim().length < 2} />
          <Btn kind="ghost" title="Odustani" onPress={() => setAdding(false)} />
        </Card>
      ) : <Btn kind="ghost" title="+ Dodaj igrača" onPress={() => setAdding(true)} />)}

      {team.canManage && (
        <Muted>
          Pozicija igrača određuje formaciju: broj igrača u obrani, veznom redu i napadu (npr. 4-3-3).
          Igrači na klupi se ne broje. Dodir na igrača otvara njegovu statistiku kroz godine.
        </Muted>
      )}
    </ScrollView>
  );
}

/** Formacija na terenu: napad gore, vratar dolje. */
function Pitch({ players, formation }: { players: Player[]; formation: Formation }) {
  const { p } = useTheme();
  const starters = players.filter((x) => x.starter);
  const rows: Position[] = ['FWD', 'MID', 'DEF', 'GK'];
  return (
    <View accessibilityLabel={`Formacija ${formation.label || 'nije složena'}`}
      style={{ backgroundColor: p.accentSoft, borderColor: p.border, borderWidth: 1, borderRadius: 14, padding: 12, gap: 10 }}>
      {rows.map((pos) => {
        const line = starters.filter((x) => x.position === pos);
        return (
          <View key={pos} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 }}>
            <Muted style={{ width: 34, fontWeight: '700' }}>{POSITION_SHORT[pos]}</Muted>
            <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6 }}>
              {line.map((pl) => (
                <View key={pl.id} style={{ backgroundColor: p.surface, borderColor: p.border, borderWidth: 1, borderRadius: 10, paddingVertical: 4, paddingHorizontal: 8, alignItems: 'center', minWidth: 64 }}>
                  <T bold style={{ color: p.accent, fontSize: 13 }}>{pl.shirtNumber ?? '–'}</T>
                  <T style={{ fontSize: 11 }} numberOfLines={1}>{pl.name.split(' ').slice(-1)[0]}</T>
                </View>
              ))}
            </View>
          </View>
        );
      })}
    </View>
  );
}
