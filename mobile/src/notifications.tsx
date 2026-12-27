import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { AppState, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { get, post, type AppNotification, type Notifications } from './api';
import { useTheme } from './theme';
import { Btn, Card, Empty, Muted, T } from './ui';
import { Icon } from './icons';
import { openLink } from './links';

const POLL_MS = 60_000;

const Ctx = createContext<{ unread: number; setUnread: (n: number) => void; refresh: () => void }>({
  unread: 0, setUnread: () => {}, refresh: () => {},
});

/** Broj nepročitanih obavijesti: osvježava se svaku minutu i kad se aplikacija vrati u prvi plan. */
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const [unread, setUnread] = useState(0);
  const refresh = useCallback(() => {
    get<{ unread: number }>('/notifications?count=1').then((r) => setUnread(r.unread)).catch(() => undefined);
  }, []);
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, POLL_MS);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') refresh(); });
    return () => { clearInterval(t); sub.remove(); };
  }, [refresh]);
  return <Ctx.Provider value={{ unread, setUnread, refresh }}>{children}</Ctx.Provider>;
}
export const useUnread = () => useContext(Ctx);

/** Zvonce u zaglavlju ekrana, sa značkom nepročitanih. */
export function BellButton({ navigation }: { navigation: { navigate: (name: string) => void } }) {
  const { p } = useTheme();
  const { unread } = useUnread();
  return (
    <Pressable onPress={() => navigation.navigate('Notifications')} hitSlop={10} style={{ paddingHorizontal: 14, paddingVertical: 4 }}
      accessibilityRole="button" accessibilityLabel={unread ? `Obavijesti, nepročitano: ${unread}` : 'Obavijesti'}>
      <Icon name="bell" size={22} color={p.text} />
      {unread > 0 && (
        <View style={{ position: 'absolute', top: -2, right: 6, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4,
          backgroundColor: p.danger, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>{unread > 99 ? '99+' : unread}</Text>
        </View>
      )}
    </Pressable>
  );
}

function ago(iso: string) {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 1) return 'upravo';
  if (min < 60) return `prije ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `prije ${h} h`;
  return new Date(iso).toLocaleString('hr-HR', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function NotificationsScreen({ navigation }: any) {
  const { p } = useTheme();
  const { unread, setUnread } = useUnread();
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try { const r = await get<Notifications>('/notifications'); setItems(r.items); setUnread(r.unread); }
    catch { setItems((x) => x ?? []); }
  }, [setUnread]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  function open(n: AppNotification) {
    if (!n.read) {
      setItems((xs) => xs?.map((x) => (x.id === n.id ? { ...x, read: true } : x)) ?? null);
      post<{ unread: number }>('/notifications/read', { ids: [n.id] }).then((r) => setUnread(r.unread)).catch(() => undefined);
    }
    openLink(navigation, n.link);
  }
  async function readAll() {
    const r = await post<{ unread: number }>('/notifications/read', {});
    setUnread(r.unread);
    setItems((xs) => xs?.map((x) => ({ ...x, read: true })) ?? null);
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 10 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}>
      {unread > 0 && <Btn kind="ghost" title="Označi sve kao pročitano" onPress={readAll} />}
      {items === null && <Empty>Učitavanje…</Empty>}
      {items?.length === 0 && <Empty>Nema obavijesti.</Empty>}
      {items?.map((n) => (
        <Pressable key={n.id} onPress={() => open(n)} accessibilityRole="button">
          <Card style={n.read ? undefined : { borderColor: p.accent, backgroundColor: p.accentSoft }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {!n.read && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: p.accent }} />}
              <T bold style={{ flex: 1 }}>{n.title}</T>
              {!!n.link && <Icon name="arrowRight" size={16} color={p.muted} />}
            </View>
            {!!n.body && <T>{n.body}</T>}
            <Muted>{ago(n.createdAt)}</Muted>
          </Card>
        </Pressable>
      ))}
    </ScrollView>
  );
}
