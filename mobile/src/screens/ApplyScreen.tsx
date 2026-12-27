import { useEffect, useLayoutEffect, useState } from 'react';
import { Alert, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { get, post, uploadFile, type League, type Position, type Team, type TeamApplication, type User } from '../api';
import { useAuth } from '../auth';
import { useTheme } from '../theme';
import { Banner, Btn, Card, Chip, Field, H1, Muted, Screen, T, s } from '../ui';
import { POSITION_LABEL } from '../pitch';
import { fmtMoney } from './LeaguesScreen';

// Redom kao na terenu i u brojanju: napad, vezni red, obrana, vratar.
const POSITIONS: Position[] = ['FWD', 'MID', 'DEF', 'GK'];
const MAX_DOC_BYTES = 5 * 1024 * 1024;
const DOC_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'];

interface Row { name: string; position: Position; shirtNumber: string; starter: boolean }
const newRow = (): Row => ({ name: '', position: 'MID', shirtNumber: '', starter: true });
interface Doc { uri: string; name: string; mimeType: string }

/**
 * Prijava ekipe na natjecanje s mobitela: naziv ekipe, sastav i (kad se naplaćuje kotizacija)
 * potvrda uplate. Prijavitelj time postaje kapetan ekipe.
 */
export default function ApplyScreen({ route, navigation }: any) {
  const league: League = route.params.league;
  const { user, setCurrentUser } = useAuth();
  const { p } = useTheme();
  const [myTeams, setMyTeams] = useState<Team[]>([]);
  const [teamId, setTeamId] = useState('');
  const [teamName, setTeamName] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [rows, setRows] = useState<Row[]>([newRow()]);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useLayoutEffect(() => { navigation.setOptions({ title: `Prijava – ${league.name}` }); }, [navigation, league.name]);
  useEffect(() => {
    get<Team[]>('/teams').then((t) => setMyTeams(t.filter((x) => x.captain_id === user?.id))).catch(() => undefined);
  }, [user?.id]);

  const format = `${league.outfield_players}+${league.has_goalkeeper ? 1 : 0}`;
  const filled = rows.filter((r) => r.name.trim().length >= 2);

  async function pickDoc() {
    setError('');
    const r = await DocumentPicker.getDocumentAsync({ type: [...DOC_TYPES], copyToCacheDirectory: true });
    if (r.canceled || !r.assets?.[0]) return;
    const a = r.assets[0];
    const mimeType = a.mimeType ?? '';
    if (!DOC_TYPES.includes(mimeType)) return setError('Prilog mora biti PDF ili slika (JPEG, PNG, WEBP, HEIC).');
    if ((a.size ?? 0) > MAX_DOC_BYTES) return setError('Prilog je veći od 5 MB.');
    setDoc({ uri: a.uri, name: a.name, mimeType });
  }

  async function submit() {
    if (!teamId && teamName.trim().length < 2) return setError('Upiši naziv ekipe ili odaberi postojeću.');
    setBusy(true); setError('');
    try {
      const a = await post<TeamApplication>('/applications', {
        leagueId: league.id,
        teamId: teamId || null,
        teamName: teamId ? undefined : teamName.trim(),
        contactPhone: phone || null,
        note: note || null,
        roster: filled.map((r) => ({
          name: r.name.trim(), position: r.position, starter: r.starter,
          shirtNumber: r.shirtNumber ? Number(r.shirtNumber) : null,
        })),
      });
      if (doc) await uploadFile(`/applications/${a.id}/document`, doc.uri, doc.name, doc.mimeType);
      // Prijavitelj je od sada kapetan – osvježi prijavljenog korisnika da se ovlasti odmah vide.
      await get<User>('/auth/me').then(setCurrentUser).catch(() => undefined);
      Alert.alert('Prijava je poslana',
        'Ekipu od sada vodiš kao kapetan i možeš složiti sastav. Organizator će potvrditi ulazak u natjecanje.',
        [{ text: 'U redu', onPress: () => navigation.replace('Team', { teamId: a.team_id, leagueId: league.id }) }]);
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  const patchRow = (i: number, body: Partial<Row>) => setRows(rows.map((x, j) => j === i ? { ...x, ...body } : x));

  return (
    <Screen>
      <H1>Prijava ekipe</H1>
      <Muted>
        {league.name} · format {format} ({league.outfield_players} u polju{league.has_goalkeeper ? ' + vratar' : ', bez vratara'}).
        Nakon prijave vodiš ekipu kao kapetan; organizator prijavu još treba prihvatiti.
      </Muted>

      {myTeams.length > 0 && (
        <>
          <T bold>Ekipa</T>
          <View style={s.wrap}>
            <Chip label="Nova ekipa" active={!teamId} onPress={() => setTeamId('')} />
            {myTeams.map((t) => <Chip key={t.id} label={t.name} active={teamId === t.id} onPress={() => setTeamId(t.id)} />)}
          </View>
        </>
      )}
      {!teamId && <Field label="Naziv nove ekipe" value={teamName} onChangeText={setTeamName} placeholder="npr. Ulični Lavovi" />}
      <Field label="Kontakt telefon (neobavezno)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
      <Field label="Poruka organizatoru (neobavezno)" value={note} onChangeText={setNote} multiline numberOfLines={2}
        placeholder="npr. kotizacija plaćena 3. 5." />

      {league.fee_enabled && (
        <Card>
          <T bold>Kotizacija {fmtMoney(league.fee_amount ?? 0, league.fee_currency)} po ekipi</T>
          {!!league.fee_note && <Muted>{league.fee_note}</Muted>}
          <Muted>Priloži potvrdu uplate (PDF ili slika, do 5 MB). Možeš je dodati i poslije, dok organizator ne odluči.</Muted>
          <Btn kind="ghost" title={doc ? `Priloženo: ${doc.name}` : 'Odaberi potvrdu uplate'} onPress={pickDoc} />
          {doc && <Btn kind="ghost" title="Ukloni prilog" onPress={() => setDoc(null)} />}
        </Card>
      )}

      <T bold>Sastav ({filled.length})</T>
      <Muted>Pozicije određuju formaciju (npr. {league.outfield_players === 5 ? '2-1-2' : '4-3-3'}). Sastav možeš dopuniti i kasnije.</Muted>
      {rows.map((r, i) => (
        <Card key={i}>
          <Field label={`Igrač ${i + 1}`} value={r.name} onChangeText={(v) => patchRow(i, { name: v })} placeholder="Ime i prezime" />
          <Field label="Broj na dresu (neobavezno)" value={r.shirtNumber} onChangeText={(v) => patchRow(i, { shirtNumber: v })} keyboardType="number-pad" />
          <View style={s.wrap}>
            {POSITIONS.map((x) => <Chip key={x} label={POSITION_LABEL[x]} active={r.position === x} onPress={() => patchRow(i, { position: x })} />)}
            <Chip label={r.starter ? 'U postavi' : 'Na klupi'} active={r.starter} onPress={() => patchRow(i, { starter: !r.starter })} />
          </View>
          {rows.length > 1 && <Btn kind="ghost" title="Ukloni igrača" onPress={() => setRows(rows.filter((_, j) => j !== i))} />}
        </Card>
      ))}
      <Btn kind="ghost" title="+ Dodaj igrača" onPress={() => setRows([...rows, newRow()])} />

      {!!error && <Banner kind="error">{error}</Banner>}
      <Btn title="Pošalji prijavu" onPress={submit} busy={busy} />
      <Muted style={{ color: p.muted }}>Prijavom nastaje ekipa i ti postaješ njezin kapetan.</Muted>
    </Screen>
  );
}
