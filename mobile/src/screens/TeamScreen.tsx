import { useCallback, useLayoutEffect, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { del, get, patch, post, put, type Formation, type Player, type Position, type TeamDetail } from '../api';
import { useTheme } from '../theme';
import { Banner, Btn, Card, Chip, Empty, Field, H1, Muted, Sheet, T, s } from '../ui';
import { Icon } from '../icons';
import { Pitch, PITCH_LINES, POSITION_LABEL, type LineupUpdate } from '../pitch';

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
  const [dragging, setDragging] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setTeam(await get<TeamDetail>(`/teams/${teamId}${leagueId ? `?leagueId=${leagueId}` : ''}`)); setError(''); }
    catch (e) { setError((e as Error).message); }
  }, [teamId, leagueId]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  useLayoutEffect(() => { if (team) navigation.setOptions({ title: team.name }); }, [navigation, team]);

  /** Premještanje na terenu (linija, klupa, mjesto u liniji): odmah se vidi, a poslužitelj vrati sastav i formaciju. */
  async function move(updates: LineupUpdate[]) {
    const byId = new Map(updates.map((u) => [u.id, u]));
    setTeam((t) => (t ? { ...t, players: t.players.map((x) => ({ ...x, ...byId.get(x.id) })) } : t));
    try {
      const r = await put<{ players: Player[]; formation: Formation }>(
        `/teams/${teamId}/lineup${team?.league ? `?leagueId=${team.league.id}` : ''}`, { players: updates });
      setTeam((t) => (t ? { ...t, players: r.players, formation: r.formation } : t));
    } catch (e) { Alert.alert('Greška', (e as Error).message); await load(); }
  }

  /** Uređivanje podataka igrača (ime, broj na dresu). */
  async function saveData(player: Player, body: { name: string; shirtNumber: number | null }) {
    setBusy(true);
    try { await patch(`/teams/${teamId}/players/${player.id}`, body); setEditing(null); await load(); }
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

  const editingPlayer = team.players.find((x) => x.id === editing) ?? null;

  const f = team.formation;
  const starters = team.players.filter((x) => x.starter);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 12 }}
      scrollEnabled={!dragging}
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
        {/* Redom kao na terenu: napad, vezni red, obrana, vratar. */}
        {/* Četiri linije u jednom redu, a klupa ispod njih preko cijele širine. */}
        <View style={{ alignSelf: 'stretch', gap: 6, marginTop: 6 }}>
          <View style={{ flexDirection: 'row', gap: 6 }}>
            {PITCH_LINES.map((pos) => (
              <View key={pos} style={{ flex: 1, alignItems: 'center', paddingVertical: 4, paddingHorizontal: 4, borderRadius: 8, backgroundColor: p.surface2 }}>
                <Muted style={{ fontSize: 11 }}>{POSITION_LABEL[pos]}</Muted>
                <T bold>{pos === 'GK' ? f.goalkeepers : f.lines.find((l) => l.position === pos)?.count ?? 0}</T>
              </View>
            ))}
          </View>
          <View style={{ alignItems: 'center', paddingVertical: 4, paddingHorizontal: 10, borderRadius: 8, backgroundColor: p.surface2 }}>
            <Muted style={{ fontSize: 11 }}>Klupa</Muted>
            <T bold>{team.players.length - starters.length}</T>
          </View>
        </View>
      </Card>
      {f.valid
        ? <Banner kind="ok" icon="checkCircle">Prva postava odgovara formatu {f.format}.</Banner>
        : f.problems.map((pr, i) => <Banner key={i} kind="warn">{pr}</Banner>)}

      <Pitch players={team.players} formation={f} editable={team.canManage} onChange={move} onDragChange={setDragging} />

      <T bold>Sastav</T>
      {team.canManage && <Muted>Pozicija i klupa mijenjaju se na terenu; ovdje olovka uređuje ime i broj na dresu, a kanta uklanja igrača.</Muted>}
      {team.canManage && <Btn kind="ghost" title="+ Dodaj igrača" onPress={() => setAdding(true)} />}
      {team.players.length === 0 && <Empty>Sastav je prazan.</Empty>}
      {/* Istim redom kao na terenu: napad, vezni red, obrana, vratar, pa klupa – jedna kartica po liniji. */}
      {[...PITCH_LINES.map((pos) => ({ key: pos, title: POSITION_LABEL[pos], list: team.players.filter((x) => x.starter && x.position === pos) })),
        { key: 'BENCH', title: 'Klupa', list: team.players.filter((x) => !x.starter) }]
        .filter((g) => g.list.length > 0)
        .map((g) => (
          <Card key={g.key} style={{ gap: 0, paddingVertical: 6 }}>
            <Muted style={{ fontWeight: '700', paddingVertical: 6 }}>{g.title.toUpperCase()} · {g.list.length}</Muted>
            {g.list.map((pl, i) => (
              <View key={pl.id} style={{ borderTopWidth: i ? 1 : 0, borderTopColor: p.border, paddingVertical: 8 }}>
                <View style={s.row}>
                  <View style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center',
                    backgroundColor: pl.shirtNumber === null ? p.surface2 : p.accentSoft }}>
                    <T bold style={{ color: pl.shirtNumber === null ? p.muted : p.accent }}>{pl.shirtNumber ?? '–'}</T>
                  </View>
                  <Pressable style={{ flex: 1, paddingVertical: 4 }} onPress={() => navigation.navigate('Player', { playerId: pl.id })}
                    accessibilityRole="button" accessibilityLabel={`Statistika – ${pl.name}`}>
                    <T bold>{pl.name}</T>
                    {!pl.starter && <Muted>{POSITION_LABEL[pl.position]}</Muted>}
                  </Pressable>
                  {team.canManage && (
                    <>
                      <Pressable onPress={() => setEditing(pl.id)} hitSlop={8} style={{ padding: 6 }}
                        accessibilityRole="button" accessibilityLabel={`Uredi – ${pl.name}`}>
                        <Icon name="edit" size={20} color={p.muted} />
                      </Pressable>
                      <Pressable onPress={() => removePlayer(pl)} hitSlop={8} style={{ padding: 6 }}
                        accessibilityRole="button" accessibilityLabel={`Ukloni – ${pl.name}`}>
                        <Icon name="trash" size={20} color={p.danger} />
                      </Pressable>
                    </>
                  )}
                </View>
              </View>
            ))}
          </Card>
        ))}

      {team.canManage && (
        <Sheet visible={adding} title="Novi igrač" subtitle={team.name} onClose={() => setAdding(false)}>
          <Field label="Ime i prezime" value={name} onChangeText={setName} />
          <Field label="Broj na dresu (neobavezno)" value={shirt} onChangeText={setShirt} keyboardType="number-pad" />
          <T bold>Pozicija</T>
          <View style={s.wrap}>{PITCH_LINES.map((x) => <Chip key={x} label={POSITION_LABEL[x]} active={pos === x} onPress={() => setPos(x)} />)}</View>
          <Btn title="Dodaj u sastav" onPress={addPlayer} busy={busy} disabled={name.trim().length < 2} />
          <Btn kind="ghost" title="Odustani" onPress={() => setAdding(false)} />
        </Sheet>
      )}
      {team.canManage && (
        <Sheet visible={!!editingPlayer} title="Uredi igrača" subtitle={editingPlayer ? POSITION_LABEL[editingPlayer.position] : undefined}
          onClose={() => setEditing(null)}>
          {editingPlayer && <EditPlayer player={editingPlayer} busy={busy}
            onSave={(body) => saveData(editingPlayer, body)} onCancel={() => setEditing(null)} />}
        </Sheet>
      )}

      {team.canManage && (
        <Muted>
          Zapis formacije ide od obrane prema napadu (4-3-3 = 4 obrane, 3 vezna, 3 napadača). Igrači na klupi se ne broje.
          Dodir na ime u sastavu otvara statistiku igrača kroz godine.
        </Muted>
      )}
    </ScrollView>
  );
}

/** Ime i broj na dresu – pozicija se mijenja na terenu. */
function EditPlayer({ player, busy, onSave, onCancel }: {
  player: Player; busy: boolean; onSave: (body: { name: string; shirtNumber: number | null }) => void; onCancel: () => void;
}) {
  const [name, setName] = useState(player.name);
  const [nr, setNr] = useState(player.shirtNumber?.toString() ?? '');
  const nrOk = nr.trim() === '' || (/^\d{1,2}$/.test(nr.trim()) && +nr >= 1);
  return (
    <View style={{ gap: 8 }}>
      <Field label="Ime i prezime" value={name} onChangeText={setName} maxLength={80} />
      <Field label="Broj na dresu (neobavezno)" value={nr} onChangeText={setNr} keyboardType="number-pad" maxLength={2}
        error={nrOk ? undefined : 'Broj od 1 do 99.'} />
      <View style={s.row}>
        <View style={{ flex: 1 }}><Btn title="Spremi" busy={busy} disabled={name.trim().length < 2 || !nrOk}
          onPress={() => onSave({ name: name.trim(), shirtNumber: nr.trim() === '' ? null : Number(nr) })} /></View>
        <View style={{ flex: 1 }}><Btn kind="ghost" title="Odustani" onPress={onCancel} /></View>
      </View>
    </View>
  );
}
