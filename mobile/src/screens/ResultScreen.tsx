import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { enqueueResult, subscribePending, flushQueue, type ResultOp } from '../offline';
import type { Match } from '../api';
import { useTheme } from '../theme';
import { Banner, Btn, Card, H1, Muted, Screen } from '../ui';

function Counter({ name, value, onChange }: { name: string; value: number; onChange: (v: number) => void }) {
  const { p } = useTheme();
  const round = { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', backgroundColor: p.surface2 } as const;
  return (
    <Card style={{ alignItems: 'center', flex: 1, paddingVertical: 18 }}>
      <Text style={{ color: p.text, fontWeight: '700', textAlign: 'center' }} numberOfLines={2}>{name}</Text>
      <Text style={{ color: p.text, fontSize: 64, fontWeight: '800' }} accessibilityLiveRegion="polite">{value}</Text>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Pressable accessibilityLabel={`Smanji ${name}`} style={round} onPress={() => onChange(Math.max(0, value - 1))}><Text style={{ color: p.text, fontSize: 30 }}>−</Text></Pressable>
        <Pressable accessibilityLabel={`Povećaj ${name}`} style={[round, { backgroundColor: p.accent }]} onPress={() => onChange(value + 1)}><Text style={{ color: p.accentText, fontSize: 30 }}>+</Text></Pressable>
      </View>
    </Card>
  );
}

export default function ResultScreen({ route, navigation }: any) {
  const match: Match = route.params.match;
  const [home, setHome] = useState(match.home_score ?? 0);
  const [away, setAway] = useState(match.away_score ?? 0);
  const [started, setStarted] = useState(match.status === 'live');
  const [pending, setPending] = useState<ResultOp[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => subscribePending(setPending), []);
  useEffect(() => () => clearTimeout(timer.current), []);

  // Svaka promjena rezultata se (nakon kratke stanke) sprema u offline red kao "uživo" unos.
  function update(h: number, a: number) {
    setHome(h); setAway(a); setStarted(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void enqueueResult({ matchId: match.id, homeScore: h, awayScore: a, status: 'live' }), 600);
  }
  function finish() {
    Alert.alert('Završiti utakmicu?', `${match.home_name} ${home} : ${away} ${match.away_name}\nKonačan rezultat ulazi u tablicu.`, [
      { text: 'Odustani', style: 'cancel' },
      { text: 'Završi', style: 'default', onPress: async () => {
        clearTimeout(timer.current);
        await enqueueResult({ matchId: match.id, homeScore: home, awayScore: away, status: 'finished' });
        await flushQueue().catch(() => undefined);
        navigation.goBack();
      } },
    ]);
  }
  const waiting = pending.filter((o) => o.matchId === match.id).length;

  return (
    <Screen>
      <H1>{match.home_name} – {match.away_name}</H1>
      <Muted>{match.league_name} · {match.round}. kolo</Muted>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Counter name={match.home_name ?? 'Domaćin'} value={home} onChange={(v) => update(v, away)} />
        <Counter name={match.away_name ?? 'Gost'} value={away} onChange={(v) => update(home, v)} />
      </View>
      {waiting > 0
        ? <Banner kind="warn" icon="clock">Spremljeno na uređaju, šalje se čim bude veze.</Banner>
        : started && <Banner kind="ok" icon="checkCircle">Sinkronizirano – rezultat je vidljiv uživo.</Banner>}
      {!started && <Btn kind="ghost" title="Počni utakmicu (0 : 0)" onPress={() => update(0, 0)} />}
      <Btn title="Završi utakmicu" onPress={finish} disabled={!started} />
    </Screen>
  );
}
