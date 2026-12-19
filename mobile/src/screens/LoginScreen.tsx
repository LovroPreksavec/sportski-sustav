import { useState } from 'react';
import { KeyboardAvoidingView, Platform, View } from 'react-native';
import { useAuth } from '../auth';
import { API_URL } from '../config';
import { Banner, Btn, Field, H1, Muted } from '../ui';
import { useTheme } from '../theme';
import { Logo } from '../icons';

export default function LoginScreen() {
  const { login } = useAuth();
  const { p } = useTheme();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true); setError('');
    try { await login(email.trim(), password); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: p.bg, justifyContent: 'center', padding: 24, gap: 14 }}>
      <View style={{ gap: 4 }}><View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}><Logo /><H1>TerenLiga</H1></View><Muted>Prijavi se računom s weba. Račun otvaraš na web aplikaciji.</Muted></View>
      <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
      <Field label="Lozinka" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" onSubmitEditing={submit} />
      {!!error && <Banner kind="error">{error}</Banner>}
      <Btn title="Prijavi se" onPress={submit} busy={busy} disabled={!email || !password} />
      <Muted>Poslužitelj: {API_URL}</Muted>
    </KeyboardAvoidingView>
  );
}
