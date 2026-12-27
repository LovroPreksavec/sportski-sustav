import { useCallback, useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../auth';
import { ApiError, get, post, type Captcha } from '../api';
import { API_URL } from '../config';
import { Banner, Btn, Field, H1, Muted, T, useKeyboardAwareScroll } from '../ui';
import { useTheme } from '../theme';
import { Icon, Logo } from '../icons';

type Mode = 'login' | 'register';

export default function LoginScreen() {
  const { login, register } = useAuth();
  const { p } = useTheme();
  const insets = useSafeAreaInsets();
  const kb = useKeyboardAwareScroll();
  const [mode, setMode] = useState<Mode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [unverified, setUnverified] = useState(false);   // prijava odbijena: email nije potvrđen
  const [sentTo, setSentTo] = useState('');              // registracija uspjela: čeka se potvrda
  const [resent, setResent] = useState(false);
  const [captcha, setCaptcha] = useState<Captcha | null>(null);
  const [captchaAnswer, setCaptchaAnswer] = useState('');

  /** Nova slika; poslužitelj svaku captchu provjerava samo jednom, pa nakon neuspjeha treba nova. */
  const loadCaptcha = useCallback(async () => {
    setCaptchaAnswer('');
    try { setCaptcha(await get<Captcha>('/auth/captcha')); }
    catch (e) { setCaptcha(null); setError((e as Error).message); }
  }, []);
  // Captcha vrijedi ograničeno (10 min) – istekla se zamijeni sama.
  useEffect(() => {
    if (mode !== 'register' || !captcha) return;
    const t = setTimeout(() => void loadCaptcha(), Math.max(captcha.expiresInSec - 15, 30) * 1000);
    return () => clearTimeout(t);
  }, [mode, captcha, loadCaptcha]);

  const reg = mode === 'register';
  const mismatch = reg && password2.length > 0 && password !== password2;
  const canSubmit = reg
    ? name.trim().length >= 2 && !!email.trim() && password.length >= 8 && password === password2
      && !!captcha && captchaAnswer.trim().length >= 5
    : !!email.trim() && !!password;

  const switchMode = (m: Mode) => {
    setMode(m); setError(''); setUnverified(false); setResent(false); setPassword2('');
    if (m === 'register') void loadCaptcha();
  };

  async function submit() {
    if (!canSubmit || busy) return;
    setBusy(true); setError(''); setUnverified(false);
    try {
      if (reg) {
        const r = await register(email.trim(), name.trim(), password, { captchaId: captcha!.id, captchaAnswer });
        setSentTo(r.email); setResent(false);
      } else await login(email.trim(), password);
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof ApiError && e.code === 'EMAIL_NOT_VERIFIED') setUnverified(true);
      if (reg) void loadCaptcha();
    } finally { setBusy(false); }
  }

  async function resend(to: string) {
    setBusy(true); setError('');
    try { await post('/auth/resend-verification', { email: to }); setResent(true); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }

  const header = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}><Logo /><H1>TerenLiga</H1></View>
  );

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: p.bg }}>
      <ScrollView {...kb}
        contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 24, paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24, gap: 14 }}
        keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}>
        {sentTo ? (
          <>
            {header}
            <View style={{ alignItems: 'center', gap: 10, paddingVertical: 12 }}>
              <Icon name="mail" size={48} color={p.accent} />
              <H1>Provjeri svoj email</H1>
              <T style={{ textAlign: 'center' }}>
                Poslali smo poveznicu za potvrdu na <Text style={{ fontWeight: '700' }}>{sentTo}</Text>. Otvori je (vrijedi 24 sata), zatim se ovdje prijavi.
              </T>
            </View>
            {resent && <Banner kind="ok" icon="checkCircle">Nova poveznica je poslana.</Banner>}
            {!!error && <Banner kind="error">{error}</Banner>}
            <Btn title="Prijavi se" onPress={() => { setSentTo(''); switchMode('login'); setPassword(''); }} />
            <Btn title="Pošalji poveznicu ponovno" kind="ghost" onPress={() => resend(sentTo)} busy={busy} />
          </>
        ) : (
          <>
            <View style={{ gap: 4 }}>
              {header}
              <Muted>{reg ? 'Otvori novi račun. Nakon registracije stiže mail za potvrdu adrese.' : 'Prijavi se svojim računom.'}</Muted>
            </View>
            {reg && <Field label="Ime i prezime" value={name} onChangeText={setName} autoComplete="name" textContentType="name" />}
            <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" textContentType="emailAddress" />
            <Field label="Lozinka" password value={password} onChangeText={setPassword}
              autoComplete={reg ? 'new-password' : 'password'} textContentType={reg ? 'newPassword' : 'password'}
              error={reg && password.length > 0 && password.length < 8 ? 'Najmanje 8 znakova.' : undefined}
              onSubmitEditing={reg ? undefined : submit} />
            {reg && (
              <Field label="Ponovi lozinku" password value={password2} onChangeText={setPassword2}
                autoComplete="new-password" textContentType="newPassword"
                error={mismatch ? 'Lozinke se ne podudaraju.' : undefined} />
            )}
            {reg && (
              <View style={{ gap: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  {/* Slika ima vlastitu svijetlu pozadinu, pa je čitljiva i u tamnoj temi. */}
                  <View style={{ width: 200, height: 70, borderRadius: 8, overflow: 'hidden', backgroundColor: p.surface2, alignItems: 'center', justifyContent: 'center' }}
                    accessible accessibilityLabel="Slika sa znakovima za prepisivanje">
                    {captcha ? <SvgXml xml={captcha.svg} width={200} height={70} /> : <Muted>Učitavanje…</Muted>}
                  </View>
                  <Pressable onPress={() => void loadCaptcha()} accessibilityRole="button" accessibilityLabel="Nova slika" hitSlop={8}
                    style={{ padding: 10, borderRadius: 10, backgroundColor: p.surface2 }}>
                    <Icon name="refresh" />
                  </Pressable>
                </View>
                <Field label="Prepiši znakove sa slike" value={captchaAnswer} onChangeText={(t) => setCaptchaAnswer(t.toUpperCase())}
                  autoCapitalize="characters" autoCorrect={false} autoComplete="off" maxLength={8} onSubmitEditing={submit} />
                <Muted>Provjera da račun otvara osoba, a ne program.</Muted>
              </View>
            )}
            {!!error && <Banner kind="error">{error}</Banner>}
            {unverified && (resent
              ? <Banner kind="ok" icon="checkCircle">Nova poveznica je poslana na {email.trim()}.</Banner>
              : <Btn title="Pošalji poveznicu za potvrdu ponovno" kind="ghost" onPress={() => resend(email.trim())} busy={busy} />)}
            <Btn title={reg ? 'Registriraj se' : 'Prijavi se'} onPress={submit} busy={busy} disabled={!canSubmit} />
            <Pressable onPress={() => switchMode(reg ? 'login' : 'register')} accessibilityRole="button" style={{ alignItems: 'center', padding: 6 }}>
              <Text style={{ color: p.accent, fontWeight: '600' }}>{reg ? 'Već imaš račun? Prijavi se' : 'Nemaš račun? Registriraj se'}</Text>
            </Pressable>
            <Muted>Poslužitelj: {API_URL}</Muted>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
