import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { get, type League } from '../api';
import { useTheme } from '../theme';
import { Banner, Card, Empty, H1, Muted, T, s } from '../ui';
import { Icon } from '../icons';

export const LEAGUE_STATUS: Record<League['status'], string> = { draft: 'U pripremi', active: 'U tijeku', finished: 'Završena' };

/** Iznos kotizacije (iz baze dolazi kao numeric, tj. string). */
export const fmtMoney = (amount: number | string, currency = 'EUR') => {
  const n = typeof amount === 'string' ? Number(amount) : amount;
  try { return new Intl.NumberFormat('hr-HR', { style: 'currency', currency }).format(n); }
  catch { return `${n.toFixed(2)} ${currency}`; }
};

/** Popis liga/turnira – dostupan svima, pa i običnom korisniku koji samo prati natjecanje. */
export default function LeaguesScreen() {
  const { p } = useTheme();
  const nav = useNavigation<any>();
  const [leagues, setLeagues] = useState<League[]>([]);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try { setLeagues(await get<League[]>('/leagues')); setError(''); }
    catch (e) { setError((e as Error).message); }
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <View><H1>Lige i turniri</H1><Muted>Otvori ligu za tablicu, raspored i rezultate.</Muted></View>
      {!!error && <Banner kind="error">{error}</Banner>}
      {leagues.length === 0 && !error && <Empty>Još nema objavljenih liga.</Empty>}
      {leagues.map((l) => (
        <Pressable key={l.id} onPress={() => nav.navigate('League', { league: l })}>
          <Card>
            <View style={s.row}>
              <View style={{ flex: 1 }}>
                <T bold>{l.name}</T>
                <Muted>{l.sport} · {LEAGUE_STATUS[l.status]} · {l.team_count ?? 0} ekipa · {l.match_count ?? 0} utakmica</Muted>
                {l.fee_enabled && <Muted>Kotizacija: {fmtMoney(l.fee_amount ?? 0, l.fee_currency)} po ekipi</Muted>}
              </View>
              <Icon name="arrowRight" size={18} color={p.muted} />
            </View>
          </Card>
        </Pressable>
      ))}
    </ScrollView>
  );
}
