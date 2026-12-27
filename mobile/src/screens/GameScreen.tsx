import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { Alert, Linking, Platform, Pressable, RefreshControl, ScrollView, Share, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { get, post, type Game, type Person } from '../api';
import { useTheme } from '../theme';
import { Banner, Btn, Card, Chip, Empty, Field, H1, Muted, Sheet, T, s } from '../ui';
import { Icon } from '../icons';
import { mapLinks } from '../maps';
import { GameForm, RADII, fmtWhen } from '../games';

const STATUS_LABEL = { accepted: 'dolazi', invited: 'pozvan', declined: 'ne dolazi' } as const;
const SOURCE_LABEL = { direct: 'po imenu', nearby: 'u okolici', link: 'poveznicom', self: 'sam se javio' } as const;

/** Jedna utakmica izvan turnira: dolazak, pozivi i dijeljenje poveznice. */
export default function GameScreen({ route, navigation }: any) {
  const { p } = useTheme();
  const gameId: string = route.params.gameId;
  const token: string | undefined = route.params.token;
  const q = token ? `?token=${encodeURIComponent(token)}` : '';
  const [g, setG] = useState<Game | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [sheet, setSheet] = useState<'edit' | 'invite' | null>(null);
  const [radius, setRadius] = useState<number>(5);

  const load = useCallback(async () => {
    try { setG(await get<Game>(`/games/${gameId}${q}`)); setError(''); }
    catch (e) { setError((e as Error).message); }
  }, [gameId, q]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  useLayoutEffect(() => { if (g) navigation.setOptions({ title: g.title }); }, [navigation, g]);

  async function run(fn: () => Promise<unknown>, done?: string) {
    setBusy(true);
    try { await fn(); await load(); if (done) Alert.alert('Poslano', done); return true; }
    catch (e) { Alert.alert('Greška', (e as Error).message); return false; }
    finally { setBusy(false); }
  }

  if (!g) {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 16 }}>
        {error ? <Banner kind="error">{error}</Banner> : <Empty>Učitavanje…</Empty>}
      </ScrollView>
    );
  }
  const closed = g.status === 'cancelled' || g.ended;
  const maps = mapLinks(g.place);
  const pct = Math.min(100, Math.round((g.accepted / g.playersNeeded) * 100));
  const respond = (accept: boolean) => run(() => post(`/games/${g.id}/respond`, { accept, token }));

  function cancel() {
    Alert.alert('Otkazati utakmicu?', 'Svi pozvani dobivaju obavijest.', [
      { text: 'Ne', style: 'cancel' },
      { text: 'Otkaži', style: 'destructive', onPress: () => { void run(() => post(`/games/${g!.id}/cancel`)); } },
    ]);
  }
  function share() {
    const text = `${g!.title}: ${fmtWhen(g!.startsAt)}, ${g!.place}. Fali još ${g!.spotsLeft} – javi se: ${g!.shareUrl}`;
    void Share.share({ message: text });
  }
  const nearby = () => run(async () => {
    const r = await post<{ invited: number }>(`/games/${g.id}/invite-nearby`, { radiusKm: radius });
    if (!r.invited) throw new Error(`U krugu od ${radius} km trenutno nema novih dostupnih igrača.`);
  }, `Poziv je poslan dostupnim igračima u krugu od ${radius} km.`);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <View>
        <H1>{g.title}</H1>
        <Muted>{g.sport} · organizira {g.isOrganizer ? 'ti' : g.organizerName}</Muted>
      </View>
      {g.status === 'cancelled' && <Banner kind="error">Utakmica je otkazana.</Banner>}
      {g.status === 'open' && g.ended && <Banner kind="info">Utakmica je odigrana.</Banner>}

      <Card>
        <View style={s.row}><Icon name="calendar" size={18} color={p.accent} /><T bold>{fmtWhen(g.startsAt)} · {g.durationMin} min</T></View>
        <View style={s.row}><Icon name="pin" size={18} color={p.accent} /><T style={{ flex: 1 }}>{g.place}{g.distanceKm !== null ? ` · ~${g.distanceKm} km` : ''}</T></View>
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <Btn kind="ghost" title={Platform.OS === 'ios' ? 'Apple Karte' : 'Otvori u kartama'}
              onPress={() => { Linking.openURL(Platform.OS === 'ios' ? maps.apple : `geo:0,0?q=${encodeURIComponent(g.place)}`).catch(() => Linking.openURL(maps.google)); }} />
          </View>
          <View style={{ flex: 1 }}><Btn kind="ghost" title="Google Maps" onPress={() => Linking.openURL(maps.google)} /></View>
        </View>
        {!!g.note && <T>{g.note}</T>}
        <T>Igrača <T bold>{g.accepted}/{g.playersNeeded}</T>{g.spotsLeft > 0 ? ` · fali još ${g.spotsLeft}` : ' · sve je popunjeno'}</T>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: p.surface2, overflow: 'hidden' }}>
          <View style={{ width: `${pct}%`, height: '100%', backgroundColor: p.accent }} />
        </View>
      </Card>

      {!g.isOrganizer && !closed && (g.myStatus === 'accepted'
        ? <><Banner kind="ok" icon="checkCircle">Dolaziš na ovu utakmicu.</Banner><Btn kind="ghost" title="Ipak ne mogu" busy={busy} onPress={() => respond(false)} /></>
        : <>
            <Btn title={g.myStatus === 'invited' ? 'Dolazim' : 'Javi se – dolazim'} busy={busy} disabled={g.spotsLeft === 0} onPress={() => respond(true)} />
            {g.myStatus === 'invited' && <Btn kind="ghost" title="Ne mogu" onPress={() => respond(false)} />}
          </>)}

      {g.isOrganizer && !closed && (
        <Card>
          <T bold>Pozovi igrače</T>
          <Btn title="Pozovi po imenu" onPress={() => setSheet('invite')} />
          <Muted>Dostupni u okolici (najbliži prvi, do 30 po slanju{g.nearbySendsLeft !== null ? `, preostalo slanja: ${g.nearbySendsLeft}` : ''}):</Muted>
          {!g.hasLocation ? <Banner kind="info">Utakmica nema lokaciju. Uredi je i odaberi „Igra se ovdje".</Banner> : (
            <>
              <View style={s.wrap}>{RADII.map((r) => <Chip key={r} label={`${r} km`} active={radius === r} onPress={() => setRadius(r)} />)}</View>
              <Btn kind="ghost" title={`Pošalji poziv u krugu od ${radius} km`} busy={busy} disabled={g.nearbySendsLeft === 0} onPress={nearby} />
            </>
          )}
        </Card>
      )}
      {!!g.shareUrl && !closed && <Btn kind="ghost" title="Pošalji poveznicu (WhatsApp, SMS…)" onPress={share} />}

      <Card>
        <T bold>{g.isOrganizer ? 'Pozvani i odgovori' : 'Dolaze'}</T>
        {(g.players ?? []).length === 0 && <Muted>{g.isOrganizer ? 'Još nikoga nisi pozvao.' : 'Još se nitko nije javio.'}</Muted>}
        {(g.players ?? []).map((x) => (
          <View key={x.id} style={[s.row, { paddingVertical: 4 }]}>
            <T style={{ flex: 1 }}>{x.name}</T>
            <T bold style={{ color: x.status === 'accepted' ? p.ok : x.status === 'declined' ? p.danger : p.muted, fontSize: 13 }}>
              {STATUS_LABEL[x.status]}{g.isOrganizer ? ` · ${SOURCE_LABEL[x.source]}` : ''}
            </T>
          </View>
        ))}
      </Card>

      {g.isOrganizer && !closed && (
        <View style={s.row}>
          <View style={{ flex: 1 }}><Btn kind="ghost" title="Uredi" onPress={() => setSheet('edit')} /></View>
          <View style={{ flex: 1 }}><Btn kind="danger" title="Otkaži utakmicu" onPress={cancel} /></View>
        </View>
      )}

      <Sheet visible={sheet === 'edit'} title="Uredi utakmicu" onClose={() => setSheet(null)}>
        <GameForm game={g} onCancel={() => setSheet(null)} onSaved={(x) => { setSheet(null); setG({ ...g, ...x }); void load(); }} />
      </Sheet>
      <Sheet visible={sheet === 'invite'} title="Pozovi po imenu" subtitle="Pronaći se mogu samo igrači koji su to dopustili." onClose={() => setSheet(null)}>
        <InviteSearch game={g} onInvited={load} />
      </Sheet>
    </ScrollView>
  );
}

function InviteSearch({ game, onInvited }: { game: Game; onInvited: () => Promise<void> }) {
  const { p } = useTheme();
  const [q, setQ] = useState('');
  const [people, setPeople] = useState<Person[]>([]);
  const [sent, setSent] = useState<Set<string>>(new Set((game.players ?? []).map((x) => x.id)));
  const term = q.trim();

  useEffect(() => {
    if (term.length < 2) return;
    const t = setTimeout(() => {
      get<Person[]>(`/availability/people?q=${encodeURIComponent(term)}`).then(setPeople).catch(() => setPeople([]));
    }, 300);
    return () => clearTimeout(t);
  }, [term]);
  const shown = term.length >= 2 ? people : [];

  async function invite(x: Person) {
    try {
      const r = await post<{ invited: number }>(`/games/${game.id}/invite`, { userIds: [x.id] });
      setSent(new Set([...sent, x.id]));
      if (r.invited) await onInvited();
    } catch (e) { Alert.alert('Greška', (e as Error).message); }
  }

  return (
    <>
      <Field label="Ime i prezime" value={q} onChangeText={setQ} autoFocus autoCorrect={false} />
      {shown.map((x) => (
        <Pressable key={x.id} onPress={() => !sent.has(x.id) && invite(x)} accessibilityRole="button"
          style={[s.row, { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: p.border }]}>
          <View style={{ flex: 1 }}>
            <T bold>{x.name}</T>
            {x.available && <Muted>dostupan sada</Muted>}
          </View>
          <T bold style={{ color: sent.has(x.id) ? p.muted : p.accent }}>{sent.has(x.id) ? 'pozvan' : 'Pozovi'}</T>
        </Pressable>
      ))}
      {term.length >= 2 && shown.length === 0 && <Muted>Nema rezultata.</Muted>}
      {term.length < 2 && <Muted>Upiši barem dva slova.</Muted>}
    </>
  );
}
