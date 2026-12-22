import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { get, post, type League, type LeagueFormat, type Visibility } from '../api';
import { useAuth } from '../auth';
import { useTheme } from '../theme';
import { Banner, Btn, Card, Chip, Empty, Field, H1, Muted, T, s } from '../ui';
import { Icon } from '../icons';

export const LEAGUE_STATUS: Record<League['status'], string> = { draft: 'U pripremi', active: 'U tijeku', finished: 'Završena' };

/** Način igranja turnira i preglednost – isti nazivi kao u web aplikaciji. */
export const FORMAT_LABEL: Record<LeagueFormat, string> = {
  league: 'Liga', knockout: 'Eliminacija', hybrid: 'Liga + eliminacija',
};
export const FORMAT_HINT: Record<LeagueFormat, string> = {
  league: 'Svatko igra protiv svakoga; pobjednik je prvi na tablici.',
  knockout: 'Tko izgubi, ispada. Gubitnici polufinala mogu igrati za 3. mjesto.',
  hybrid: 'Ligaška faza u kojoj svaka ekipa odigra zadani broj utakmica, a najbolji prelaze u eliminaciju.',
};
export const VISIBILITY_LABEL: Record<Visibility, string> = {
  public: 'Javno', private: 'Privatno', link: 'Preko poveznice',
};
export const VISIBILITY_HINT: Record<Visibility, string> = {
  public: 'Turnir je na popisu i vidi ga svatko.',
  private: 'Vide ga samo voditelj i sudionici.',
  link: 'Nije na popisu, ali ga otvara tko ima poveznicu.',
};

/** Iznos kotizacije (iz baze dolazi kao numeric, tj. string). */
export const fmtMoney = (amount: number | string, currency = 'EUR') => {
  const n = typeof amount === 'string' ? Number(amount) : amount;
  try { return new Intl.NumberFormat('hr-HR', { style: 'currency', currency }).format(n); }
  catch { return `${n.toFixed(2)} ${currency}`; }
};

/** Popis liga/turnira – dostupan svima, pa i običnom korisniku koji samo prati natjecanje. */
export default function LeaguesScreen() {
  const { p } = useTheme();
  const { user } = useAuth();
  const nav = useNavigation<any>();
  const [leagues, setLeagues] = useState<League[]>([]);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try { setLeagues(await get<League[]>('/leagues')); setError(''); }
    catch (e) { setError((e as Error).message); }
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 16, gap: 12 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      <View><H1>Lige i turniri</H1><Muted>Otvori natjecanje za tablicu, ždrijeb, raspored i rezultate.</Muted></View>
      {!!error && <Banner kind="error">{error}</Banner>}
      {!!user && (creating
        ? <NewTournament onDone={(l) => { setCreating(false); void load(); nav.navigate('League', { league: l }); }}
            onCancel={() => setCreating(false)} />
        : <Btn title="Napravi svoj turnir" kind="ghost" onPress={() => setCreating(true)} />)}
      {leagues.length === 0 && !error && <Empty>Još nema objavljenih natjecanja.</Empty>}
      {leagues.map((l) => (
        <Pressable key={l.id} onPress={() => nav.navigate('League', { league: l })}>
          <Card>
            <View style={s.row}>
              <View style={{ flex: 1 }}>
                <T bold>{l.name}</T>
                <Muted>{l.sport} · {LEAGUE_STATUS[l.status]} · {l.team_count ?? 0} ekipa · {l.match_count ?? 0} utakmica</Muted>
                <Muted>
                  {FORMAT_LABEL[l.format]}
                  {l.visibility !== 'public' ? ` · ${VISIBILITY_LABEL[l.visibility]}` : ''}
                  {l.owner_name ? ` · vodi ${l.owner_name}` : ''}
                </Muted>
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

/**
 * Novi turnir – može ga napraviti svaki prijavljeni korisnik i time postaje njegov organizator,
 * ali samo za taj turnir. Ekipe i raspored se slažu u samom turniru.
 */
function NewTournament({ onDone, onCancel }: { onDone: (l: League) => void; onCancel: () => void }) {
  const [f, setF] = useState({
    name: '', sport: 'nogomet', format: 'league' as LeagueFormat, visibility: 'public' as Visibility,
    thirdPlace: true, leagueMatches: '3', knockoutTeams: '4',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const hybrid = f.format === 'hybrid';

  async function create() {
    setBusy(true); setError('');
    try {
      const l = await post<League>('/leagues', {
        name: f.name.trim(), sport: f.sport.trim() || 'nogomet',
        format: f.format, visibility: f.visibility, thirdPlace: f.thirdPlace,
        leagueMatches: hybrid ? Number(f.leagueMatches) || 3 : null,
        knockoutTeams: hybrid ? Number(f.knockoutTeams) || 4 : null,
      });
      onDone(l);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <Card style={{ gap: 10 }}>
      <T bold>Novi turnir</T>
      <Muted>Turnir vodi onaj tko ga napravi – ovlasti vrijede samo za njega.</Muted>
      <Field label="Naziv turnira" value={f.name} onChangeText={(name) => setF({ ...f, name })} placeholder="npr. Kup kvarta" />
      <Field label="Sport" value={f.sport} onChangeText={(sport) => setF({ ...f, sport })} />
      <Muted>Način igranja</Muted>
      <View style={s.wrap}>
        {(Object.keys(FORMAT_LABEL) as LeagueFormat[]).map((x) => (
          <Chip key={x} label={FORMAT_LABEL[x]} active={f.format === x} onPress={() => setF({ ...f, format: x })} />
        ))}
      </View>
      <Muted>{FORMAT_HINT[f.format]}</Muted>
      {f.format !== 'league' && (
        <Chip label={f.thirdPlace ? 'Igra se za 3. mjesto' : 'Bez utakmice za 3. mjesto'} active={f.thirdPlace}
          onPress={() => setF({ ...f, thirdPlace: !f.thirdPlace })} />
      )}
      {hybrid && (
        <>
          <Field label="Utakmica po ekipi u ligaškoj fazi" value={f.leagueMatches} keyboardType="number-pad"
            onChangeText={(leagueMatches) => setF({ ...f, leagueMatches })} />
          <Field label="Koliko ekipa ide u eliminaciju" value={f.knockoutTeams} keyboardType="number-pad"
            onChangeText={(knockoutTeams) => setF({ ...f, knockoutTeams })} />
        </>
      )}
      <Muted>Preglednost</Muted>
      <View style={s.wrap}>
        {(Object.keys(VISIBILITY_LABEL) as Visibility[]).map((x) => (
          <Chip key={x} label={VISIBILITY_LABEL[x]} active={f.visibility === x} onPress={() => setF({ ...f, visibility: x })} />
        ))}
      </View>
      <Muted>{VISIBILITY_HINT[f.visibility]}</Muted>
      {!!error && <Banner kind="error">{error}</Banner>}
      <View style={s.row}>
        <Btn title="Stvori turnir" onPress={create} busy={busy} disabled={f.name.trim().length < 2} style={{ flex: 1 }} />
        <Btn title="Odustani" kind="ghost" onPress={onCancel} />
      </View>
    </Card>
  );
}
