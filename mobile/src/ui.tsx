import {
  ActivityIndicator, Animated, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
  type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance, type TextInputProps, type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTheme } from './theme';
import { Icon, type IconName } from './icons';

/** Razmak između polja u koje se upisuje i gornjeg ruba tipkovnice. */
const KB_GAP = 16;

/**
 * Tipkovnica ne smije prekriti polje u koje se upisuje.
 *
 * Dva su dijela: `KeyboardAvoidingView` skraćuje sadržaj za visinu tipkovnice (na Androidu
 * s edge-to-edge prikazom sustav više ne smanjuje prozor sam), a ovaj hook zatim
 * dovuče fokusirano polje iznad tipkovnice ako je ostalo ispod nje.
 */
export function useKeyboardAwareScroll() {
  const ref = useRef<ScrollViewInstance>(null);
  const offset = useRef(0);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const sub = Keyboard.addListener('keyboardDidShow', (e) => {
      const keyboardTop = e.endCoordinates.screenY;
      // Kratka stanka: najprije se primijeni skraćenje sadržaja, pa tek onda mjerimo.
      clearTimeout(timer);
      timer = setTimeout(() => {
        const input = TextInput.State.currentlyFocusedInput();
        if (!input || !ref.current) return;
        input.measureInWindow((_x, y, _w, h) => {
          const hidden = y + h + KB_GAP - keyboardTop;
          if (hidden > 0) ref.current?.scrollTo({ y: Math.max(0, offset.current + hidden), animated: true });
        });
      }, 80);
    });
    return () => { clearTimeout(timer); sub.remove(); };
  }, []);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => { offset.current = e.nativeEvent.contentOffset.y; };
  return { ref, onScroll, scrollEventThrottle: 16 } as const;
}

/** Okvir ekrana koji vodi računa o tipkovnici; `scroll={false}` za ekrane bez pomicanja. */
export function Screen({ children, scroll = true, pad = true }: { children: ReactNode; scroll?: boolean; pad?: boolean }) {
  const { p } = useTheme();
  const insets = useSafeAreaInsets();
  const kb = useKeyboardAwareScroll();
  const style = { flex: 1, backgroundColor: p.bg } as const;
  const inner = { padding: pad ? 16 : 0, paddingBottom: 32, gap: 12 } as const;
  if (!scroll) return <View style={[style, inner, { paddingTop: insets.top * 0 }]}>{children}</View>;
  return (
    <KeyboardAvoidingView behavior="padding" style={style}>
      <ScrollView {...kb} style={style} contentContainerStyle={inner}
        keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}>
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/**
 * Skočni prozor s dna ekrana za kratke obrasce (gol, igrač, prijava…).
 *
 * Obrazac umetnut u dugi popis pojavi se izvan vidnog polja, a ekran ili ostane gdje je bio ili
 * skoči. Ovdje ekran ispod ostaje na mjestu, a prozor je uvijek pred očima. Zatvara se na X,
 * dodirom izvan prozora ili tipkom Natrag. Dok je prozor zatvoren, sadržaj se ne crta, pa se
 * obrazac pri svakom otvaranju puni iznova.
 */
export function Sheet({ visible, title, subtitle, onClose, children }: {
  visible: boolean; title: string; subtitle?: string; onClose: () => void; children: ReactNode;
}) {
  const { p } = useTheme();
  const insets = useSafeAreaInsets();
  const kb = useKeyboardAwareScroll();
  const rise = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) return;
    rise.setValue(0);
    Animated.timing(rise, { toValue: 1, duration: 220, useNativeDriver: true }).start();
  }, [visible, rise]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}
      statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.45)' }]} onPress={onClose}
          accessibilityRole="button" accessibilityLabel="Zatvori" />
        <Animated.View style={{
          maxHeight: '88%', backgroundColor: p.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20,
          paddingTop: 8, paddingBottom: insets.bottom, marginTop: insets.top,
          transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [320, 0] }) }],
        }}>
          <View style={{ alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: p.border }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: p.text, fontSize: 18, fontWeight: '800' }}>{title}</Text>
              {!!subtitle && <Text style={{ color: p.muted, fontSize: 13 }}>{subtitle}</Text>}
            </View>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Zatvori"
              style={{ padding: 6, borderRadius: 999, backgroundColor: p.surface2 }}>
              <Icon name="close" size={20} color={p.muted} />
            </Pressable>
          </View>
          <ScrollView {...kb} contentContainerStyle={{ padding: 16, paddingTop: 6, gap: 10 }}
            keyboardShouldPersistTaps="handled" keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}>
            {children}
          </ScrollView>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export const H1 = ({ children }: { children: ReactNode }) => {
  const { p } = useTheme();
  return <Text style={{ color: p.text, fontSize: 24, fontWeight: '800' }}>{children}</Text>;
};
export const Muted = ({ children, style }: { children: ReactNode; style?: object }) => {
  const { p } = useTheme();
  return <Text style={[{ color: p.muted, fontSize: 13 }, style]}>{children}</Text>;
};
export const T = ({ children, bold, style, numberOfLines }: { children: ReactNode; bold?: boolean; style?: object; numberOfLines?: number }) => {
  const { p } = useTheme();
  return <Text numberOfLines={numberOfLines} style={[{ color: p.text, fontSize: 15 }, bold && { fontWeight: '700' }, style]}>{children}</Text>;
};

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const { p } = useTheme();
  return <View style={[{ backgroundColor: p.surface, borderColor: p.border, borderWidth: 1, borderRadius: 14, padding: 14, gap: 6 }, style]}>{children}</View>;
}

export function Btn({ title, onPress, kind = 'primary', disabled, busy, style }: {
  title: string; onPress: () => void; kind?: 'primary' | 'ghost' | 'danger'; disabled?: boolean; busy?: boolean; style?: ViewStyle;
}) {
  const { p } = useTheme();
  const bg = kind === 'primary' ? p.accent : p.surface2;
  const color = kind === 'primary' ? p.accentText : kind === 'danger' ? p.danger : p.text;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled || busy}
      style={({ pressed }) => [{ backgroundColor: bg, borderRadius: 12, paddingVertical: 13, paddingHorizontal: 16, alignItems: 'center', opacity: disabled ? 0.5 : pressed ? 0.8 : 1 }, style]}>
      {busy ? <ActivityIndicator color={color} /> : <Text style={{ color, fontWeight: '700', fontSize: 16 }}>{title}</Text>}
    </Pressable>
  );
}

/** Polje za unos. `password` dodaje gumb za prikaz/skrivanje lozinke; `error` crveni rub i poruku ispod. */
export function Field({ label, password, error, ...props }: TextInputProps & { label: string; password?: boolean; error?: string }) {
  const { p } = useTheme();
  const [show, setShow] = useState(false);
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: p.muted, fontWeight: '600', fontSize: 13 }}>{label}</Text>
      <View style={{ justifyContent: 'center' }}>
        <TextInput placeholderTextColor={p.muted} {...props} secureTextEntry={password ? !show : props.secureTextEntry}
          autoCapitalize={password ? 'none' : props.autoCapitalize} autoCorrect={password ? false : props.autoCorrect}
          style={{ backgroundColor: p.surface, color: p.text, borderColor: error ? p.danger : p.border, borderWidth: 1, borderRadius: 12,
            padding: 12, paddingRight: password ? 48 : 12, fontSize: 16 }} />
        {password && (
          <Pressable onPress={() => setShow((s) => !s)} hitSlop={8} accessibilityRole="button"
            accessibilityLabel={show ? 'Sakrij lozinku' : 'Prikaži lozinku'}
            style={{ position: 'absolute', right: 6, padding: 8 }}>
            <Icon name={show ? 'eyeOff' : 'eye'} size={20} color={p.muted} />
          </Pressable>
        )}
      </View>
      {!!error && <Text style={{ color: p.danger, fontSize: 13 }}>{error}</Text>}
    </View>
  );
}

export function Chip({ label, active, onPress }: { label: string; active?: boolean; onPress: () => void }) {
  const { p } = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityState={{ selected: !!active }}
      style={{ paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1,
        borderColor: active ? p.accent : p.border, backgroundColor: active ? p.accentSoft : p.surface }}>
      <Text style={{ color: active ? p.accent : p.text, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

export function Banner({ kind, icon, children }: { kind: 'error' | 'info' | 'warn' | 'ok'; icon?: IconName; children: ReactNode }) {
  const { p } = useTheme();
  const c = kind === 'error' ? p.danger : kind === 'warn' ? p.warn : kind === 'ok' ? p.ok : p.accent;
  return (
    <View style={{ borderColor: c, borderWidth: 1, borderRadius: 12, padding: 12, backgroundColor: p.surface, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      {icon && <Icon name={icon} size={18} color={c} />}
      <Text style={{ color: c, fontWeight: '600', flexShrink: 1 }}>{children}</Text>
    </View>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <Muted style={{ textAlign: 'center', padding: 24 }}>{children}</Muted>;
export const s = StyleSheet.create({ row: { flexDirection: 'row', alignItems: 'center', gap: 8 }, wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 } });

export const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('hr-HR', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
