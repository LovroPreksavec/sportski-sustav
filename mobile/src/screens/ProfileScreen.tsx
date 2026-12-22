import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { useAuth } from '../auth';
import { flushQueue, subscribePending } from '../offline';
import { THEMES, useTheme } from '../theme';
import { Banner, Btn, Card, Chip, Field, H1, Muted, Screen, T, s } from '../ui';
import { patch, post, type User } from '../api';
import { Switch } from 'react-native';
import { View } from 'react-native';
import { API_URL } from '../config';

const ROLE: Record<string, string> = { viewer: 'Korisnik', organizer: 'Organizator', captain: 'Kapetan', referee: 'Sudac' };

export default function ProfileScreen() {
  const { user, logout } = useAuth();
  const { id, setTheme } = useTheme();
  const [pending, setPending] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => subscribePending((q) => setPending(q.length)), []);

  async function sync() {
    setBusy(true);
    try {
      const r = await flushQueue();
      Alert.alert('Sinkronizacija', r.rejected.length ? `Odbijeno: ${r.rejected.join('; ')}` : `Poslano: ${r.sent}`);
    } catch (e) { Alert.alert('Greška', (e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Screen>
      <H1>{user?.name}</H1>
      <Muted>{user?.email} · {user && ROLE[user.role]}</Muted>
      <Card>
        <T bold>Izgled</T>
        <View style={s.wrap}>{Object.entries(THEMES).map(([k, t]) => <Chip key={k} label={t.name} active={id === k} onPress={() => setTheme(k)} />)}</View>
      </Card>
      <Card>
        <T bold>Offline red čekanja</T>
        <Muted>{pending ? `${pending} unos(a) čeka slanje.` : 'Sve je sinkronizirano.'}</Muted>
        <Btn kind="ghost" title="Sinkroniziraj sada" onPress={sync} busy={busy} disabled={!pending} />
      </Card>
      <Muted>Poslužitelj: {API_URL}</Muted>
      <NotificationsCard />
      <Btn kind="danger" title="Odjava" onPress={logout} />
      <DeleteAccountCard />
    </Screen>
  );
}

/** Email obavijesti: podsjetnik na utakmicu i promjena termina/dvorane. */
function NotificationsCard() {
  const { user, setCurrentUser } = useAuth();
  const { p } = useTheme();
  const [busy, setBusy] = useState(false);
  const on = user?.notify_email !== false;

  async function toggle(next: boolean) {
    setBusy(true);
    try { setCurrentUser(await patch<User>('/auth/me/preferences', { notifyEmail: next })); }
    catch (e) { Alert.alert('Greška', (e as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <Card>
      <T bold>Obavijesti</T>
      <Muted>Podsjetnik prije utakmice i promjena termina ili dvorane. Email stiže i kad nisi u aplikaciji.</Muted>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <T style={{ flexShrink: 1 }}>Email obavijesti</T>
        <Switch value={on} onValueChange={toggle} disabled={busy} trackColor={{ true: p.accent }} />
      </View>
    </Card>
  );
}

/** Brisanje računa: lozinka -> mail s poveznicom -> potvrda u pregledniku. Nakon brisanja aplikacija sama odjavljuje (401). */
function DeleteAccountCard() {
  const { p } = useTheme();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState('');

  async function submit() {
    setBusy(true); setError('');
    try { setSentTo((await post<{ email: string }>('/auth/delete-account', { password })).email); setPassword(''); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <Card style={{ marginTop: 24, borderColor: p.danger }}>
      <T bold style={{ color: p.danger }}>Brisanje računa</T>
      {sentTo ? (
        <Banner kind="info" icon="mail">Poslali smo mail na {sentTo}. Otvori poveznicu (vrijedi 1 sat) i potvrdi brisanje.</Banner>
      ) : !open ? (
        <>
          <Muted>Trajno briše račun: ime i email se uklanjaju, a buduće rezervacije otkazuju. Brisanje potvrđuješ poveznicom iz maila.</Muted>
          <Btn kind="danger" title="Obriši račun…" onPress={() => setOpen(true)} />
        </>
      ) : (
        <>
          <Muted>Upiši lozinku, zatim ti šaljemo mail s poveznicom za konačno brisanje.</Muted>
          <Field label="Lozinka" password value={password} onChangeText={setPassword} autoComplete="password" onSubmitEditing={submit} />
          {!!error && <Banner kind="error">{error}</Banner>}
          <Btn kind="danger" title="Pošalji mail za potvrdu" onPress={submit} busy={busy} disabled={!password} />
          <Btn kind="ghost" title="Odustani" onPress={() => { setOpen(false); setError(''); setPassword(''); }} />
        </>
      )}
    </Card>
  );
}
