import { useCallback, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useIsFocused } from '@react-navigation/native';
import { post } from '../api';
import { useTheme } from '../theme';
import { Banner, Btn, Card, fmt, H1, Muted, T } from '../ui';
import { Icon } from '../icons';

interface Result { venue: string; title: string; start: string; end: string; alreadyCheckedIn: boolean }

export default function CheckInScreen() {
  const { p } = useTheme();
  const focused = useIsFocused();
  const [perm, requestPerm] = useCameraPermissions();
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const busy = useRef(false);

  const onScan = useCallback(async ({ data }: { data: string }) => {
    if (busy.current) return;       // jedan QR = jedan zahtjev (kamera javlja isti kod više puta u sekundi)
    busy.current = true;
    try { setResult(await post<Result>('/checkin', { qrToken: data })); setError(''); }
    catch (e) { setError((e as Error).message); }
  }, []);
  const reset = () => { setResult(null); setError(''); busy.current = false; };

  if (!perm) return <View style={{ flex: 1, backgroundColor: p.bg }} />;
  if (!perm.granted) {
    return (
      <View style={{ flex: 1, backgroundColor: p.bg, padding: 24, gap: 12, justifyContent: 'center' }}>
        <H1>Check-in na teren</H1><Muted>Za skeniranje QR koda terena treba nam pristup kameri.</Muted>
        <Btn title="Dopusti kameru" onPress={requestPerm} />
      </View>
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: p.bg }}>
      {/* Kamera se odmontira kad ekran nije u fokusu (štedi bateriju). */}
      {focused && !result && !error && (
        <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={onScan} />
      )}
      {!result && !error && (
        <View style={styles.overlay} pointerEvents="none">
          <View style={[styles.frame, { borderColor: p.accent }]} />
          <Text style={styles.hint}>Usmjeri kameru na QR kod terena</Text>
        </View>
      )}
      {(result || error) && (
        <View style={{ padding: 20, gap: 14, flex: 1, justifyContent: 'center' }}>
          {result ? (
            <Card>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Icon name="checkCircle" size={28} color={p.ok} />
                <H1>{result.alreadyCheckedIn ? 'Već si prijavljen' : 'Prijava uspješna'}</H1>
              </View>
              <T bold>{result.venue}</T><T>{result.title}</T><Muted>{fmt(result.start)} – {new Date(result.end).toLocaleTimeString('hr-HR', { hour: '2-digit', minute: '2-digit' })}</Muted>
            </Card>
          ) : <Banner kind="error">{error}</Banner>}
          <Btn title="Skeniraj ponovno" onPress={reset} />
        </View>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill as object, alignItems: 'center', justifyContent: 'center', gap: 20 },
  frame: { width: 240, height: 240, borderWidth: 4, borderRadius: 24 },
  hint: { color: '#fff', fontWeight: '700', backgroundColor: 'rgba(0,0,0,.55)', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, overflow: 'hidden' },
});
