import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { useAuth } from '../auth';
import { flushQueue, subscribePending } from '../offline';
import { THEMES, useTheme } from '../theme';
import { Btn, Card, Chip, H1, Muted, Screen, T, s } from '../ui';
import { View } from 'react-native';
import { API_URL } from '../config';

const ROLE: Record<string, string> = { organizer: 'Organizator', captain: 'Kapetan', referee: 'Sudac' };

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
      <Btn kind="danger" title="Odjava" onPress={logout} />
    </Screen>
  );
}
