import { useCallback, useState } from 'react';
import { Alert, RefreshControl, ScrollView, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { get, put, type Availability, type GameLists } from '../api';
import { useTheme } from '../theme';
import { Banner, Btn, Chip, Empty, H1, Muted, Sheet, T, s } from '../ui';
import { AvailabilityCard, GameCard, GameForm, RADII, locate } from '../games';

/** Igraj: utakmice izvan turnira – pozivi, moje utakmice i otvorene utakmice u okolici. */
export default function GamesScreen({ navigation }: any) {
  const { p } = useTheme();
  const [lists, setLists] = useState<GameLists | null>(null);
  const [avail, setAvail] = useState<Availability | null>(null);
  const [radius, setRadius] = useState(10);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      const [l, a] = await Promise.all([get<GameLists>(`/games?radius=${radius}`), get<Availability>('/availability')]);
      setLists(l); setAvail(a); setError('');
    } catch (e) { setError((e as Error).message); }
  }, [radius]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  async function toggle(hours: number) {
    setBusy(true);
    try {
      setAvail(avail?.availableUntil
        ? await put<Availability>('/availability', { available: false })
        : await put<Availability>('/availability', { available: true, hours, ...(await locate()) }));
      await load();
    } catch (e) { Alert.alert('Dostupnost', (e as Error).message); }
    finally { setBusy(false); }
  }
  async function setInvitable(invitable: boolean) {
    try { setAvail(await put<Availability>('/availability', { invitable })); }
    catch (e) { Alert.alert('Greška', (e as Error).message); }
  }
  const open = (id: string) => navigation.navigate('Game', { gameId: id });

  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <View>
        <H1>Igraj</H1>
        <Muted>Utakmice izvan turnira: pozovi ekipu, poznate po imenu ili igrače koji su upravo dostupni u okolici.</Muted>
      </View>
      <Btn title="+ Nova utakmica" onPress={() => setCreating(true)} />
      {!!error && <Banner kind="error">{error}</Banner>}
      {avail && <AvailabilityCard until={avail.availableUntil} invitable={avail.invitable} busy={busy} onToggle={toggle} onInvitable={setInvitable} />}

      {!lists ? <Empty>Učitavanje…</Empty> : (
        <>
          {lists.invited.length > 0 && <T bold>Pozivi i utakmice na koje dolaziš</T>}
          {lists.invited.map((g) => <GameCard key={g.id} g={g} onPress={() => open(g.id)} />)}

          <T bold>Moje utakmice</T>
          {lists.mine.length === 0 && <Muted>Još nisi napravio nijednu utakmicu.</Muted>}
          {lists.mine.map((g) => <GameCard key={g.id} g={g} onPress={() => open(g.id)} />)}

          <T bold>U okolici</T>
          <View style={s.wrap}>{RADII.map((r) => <Chip key={r} label={`${r} km`} active={radius === r} onPress={() => setRadius(r)} />)}</View>
          {!avail?.availableUntil ? <Muted>Označi se kao dostupan da vidiš otvorene utakmice blizu sebe.</Muted>
            : lists.nearby.length === 0 ? <Muted>Trenutno nema otvorenih utakmica u krugu od {radius} km.</Muted>
            : lists.nearby.map((g) => <GameCard key={g.id} g={g} onPress={() => open(g.id)} />)}
        </>
      )}

      <Sheet visible={creating} title="Nova utakmica" onClose={() => setCreating(false)}>
        <GameForm onCancel={() => setCreating(false)} onSaved={(g) => { setCreating(false); open(g.id); }} />
      </Sheet>
    </ScrollView>
  );
}
