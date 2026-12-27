import { useCallback, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { get, post, type Equipment } from '../api';
import { useTheme } from '../theme';
import { Banner, Btn, Card, Chip, Empty, Field, H1, Muted, Screen, Sheet, T, s } from '../ui';
import { View } from 'react-native';

const SEV = [['minor', 'Manje'], ['major', 'Ozbiljno'], ['unusable', 'Neuporabljivo']] as const;

export default function EquipmentScreen() {
  const { p } = useTheme();
  const [items, setItems] = useState<Equipment[]>([]);
  const [sel, setSel] = useState<Equipment | null>(null);
  const [desc, setDesc] = useState('');
  const [sev, setSev] = useState<'minor' | 'major' | 'unusable'>('minor');
  const [msg, setMsg] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => { get<Equipment[]>('/equipment').then(setItems).catch((e) => setMsg({ kind: 'error', text: e.message })); }, []);
  useFocusEffect(load);

  async function send() {
    if (!sel) return;
    setBusy(true);
    try {
      await post(`/equipment/${sel.id}/damage`, { description: desc, severity: sev });
      setMsg({ kind: 'ok', text: `Prijava za "${sel.name}" je poslana organizatoru.` });
      setSel(null); setDesc(''); setSev('minor'); load();
    } catch (e) { setMsg({ kind: 'error', text: (e as Error).message }); } finally { setBusy(false); }
  }

  return (
    <Screen>
      <H1>Prijava oštećene opreme</H1>
      {msg && <Banner kind={msg.kind}>{msg.text}</Banner>}
      <Sheet visible={!!sel} title="Prijavi oštećenje" subtitle={sel?.name} onClose={() => setSel(null)}>
        <Field label="Što je oštećeno?" value={desc} onChangeText={setDesc} multiline numberOfLines={3} placeholder="npr. puknuo šav, nedostaje mreža…" />
        <T bold>Ozbiljnost</T>
        <View style={s.wrap}>{SEV.map(([k, l]) => <Chip key={k} label={l} active={sev === k} onPress={() => setSev(k)} />)}</View>
        {msg?.kind === 'error' && <Banner kind="error">{msg.text}</Banner>}
        <Btn title="Pošalji prijavu" onPress={send} busy={busy} disabled={desc.trim().length < 3} />
        <Btn kind="ghost" title="Odustani" onPress={() => setSel(null)} />
      </Sheet>
      <Muted>Odaberi opremu koju prijavljuješ.</Muted>
      {items.length === 0 && <Empty>Nema evidentirane opreme.</Empty>}
      {items.map((e) => (
        <Card key={e.id}>
          <View style={s.row}>
            <View style={{ flex: 1 }}><T bold>{e.name}</T><Muted>{e.category}</Muted></View>
            <T bold style={{ color: e.status === 'ok' ? p.ok : p.danger }}>{e.status === 'ok' ? 'Ispravno' : e.status === 'damaged' ? 'Oštećeno' : 'Povučeno'}</T>
          </View>
          <Btn kind="ghost" title="Prijavi oštećenje" onPress={() => { setSel(e); setMsg(null); }} />
        </Card>
      ))}
    </Screen>
  );
}
