import { useMemo, useState, type ReactNode } from 'react';
import { Image, Linking, Platform, Text, View } from 'react-native';
import { apiUrl, imageSrc } from './api';
import { parseMarkdown, type Block, type Inline } from './markdown';
import { mapLinks } from './maps';
import { useTheme } from './theme';
import { openLink } from './links';
import { Btn, Card, Muted, T } from './ui';
import { Icon } from './icons';

type Nav = { navigate: (name: string, params?: object) => void };

/** Slika u punoj širini, visine prema vlastitom omjeru (doznaje se pri učitavanju). */
function AutoImage({ uri, ratio: fixed, radius = 10 }: { uri: string; ratio?: number; radius?: number }) {
  const [ratio, setRatio] = useState(fixed ?? 4 / 3);
  return (
    <Image source={{ uri }} resizeMode="cover" accessibilityIgnoresInvertColors
      onLoad={fixed ? undefined : (e) => { const s = e.nativeEvent.source; if (s?.width && s?.height) setRatio(s.width / s.height); }}
      style={{ width: '100%', aspectRatio: ratio, borderRadius: radius }} />
  );
}

/** Opis stranice turnira (isti parser kao na webu, bez HTML-a). */
export function RichText({ source, navigation }: { source: string; navigation: Nav }) {
  const { p } = useTheme();
  const blocks = useMemo(() => parseMarkdown(source), [source]);

  const inline = (nodes: Inline[]): ReactNode => nodes.map((n, i) => {
    switch (n.t) {
      case 'text': return n.v;
      case 'br': return '\n';
      case 'b': return <Text key={i} style={{ fontWeight: '700' }}>{inline(n.c)}</Text>;
      case 'i': return <Text key={i} style={{ fontStyle: 'italic' }}>{inline(n.c)}</Text>;
      case 'link': return (
        <Text key={i} style={{ color: p.accent, textDecorationLine: 'underline' }} accessibilityRole="link"
          onPress={() => openLink(navigation, n.href)}>{inline(n.c)}</Text>
      );
    }
  });
  const body = { color: p.text, fontSize: 15, lineHeight: 22 } as const;

  const block = (b: Block, i: number): ReactNode => {
    switch (b.t) {
      case 'h': return <Text key={i} style={{ color: p.text, fontWeight: '800', fontSize: b.level === 1 ? 20 : b.level === 2 ? 17 : 15, marginTop: i ? 6 : 0 }}>{inline(b.c)}</Text>;
      case 'p': return <Text key={i} style={body}>{inline(b.c)}</Text>;
      case 'ul':
      case 'ol': return (
        <View key={i} style={{ gap: 4 }}>
          {b.items.map((x, j) => (
            <View key={j} style={{ flexDirection: 'row', gap: 8 }}>
              <Text style={[body, { minWidth: 18, color: p.muted }]}>{b.t === 'ul' ? '•' : `${j + 1}.`}</Text>
              <Text style={[body, { flex: 1 }]}>{inline(x)}</Text>
            </View>
          ))}
        </View>
      );
      case 'quote': return (
        <View key={i} style={{ borderLeftWidth: 4, borderLeftColor: p.accent, backgroundColor: p.accentSoft, padding: 10, borderRadius: 8 }}>
          <Text style={body}>{inline(b.c)}</Text>
        </View>
      );
      case 'hr': return <View key={i} style={{ height: 1, backgroundColor: p.border, marginVertical: 6 }} />;
      case 'images': return b.items.length === 1
        ? <AutoImage key={i} uri={apiUrl(b.items[0].src)} />
        : (
          <View key={i} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {b.items.map((x, j) => (
              <View key={j} style={{ width: '48.5%' }}><AutoImage uri={apiUrl(x.src)} ratio={4 / 3} radius={8} /></View>
            ))}
          </View>
        );
    }
  };
  return <View style={{ gap: 10 }}>{blocks.map(block)}</View>;
}

export function Cover({ id }: { id: string | null | undefined }) {
  if (!id) return null;
  return <AutoImage uri={imageSrc(id)} ratio={3} radius={14} />;
}

/** Lokacija: na iPhoneu se nudi Apple Karte, na Androidu sustavna aplikacija za karte, a uvijek i Google Maps. */
export function LocationCard({ name, url }: { name: string; url?: string | null }) {
  const { p } = useTheme();
  const links = mapLinks(name);
  const native = Platform.OS === 'ios' ? links.apple : `geo:0,0?q=${encodeURIComponent(name)}`;
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Icon name="pin" size={20} color={p.accent} />
        <View style={{ flex: 1 }}><Muted>Lokacija</Muted><T bold>{name}</T></View>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Btn kind="ghost" title={Platform.OS === 'ios' ? 'Apple Karte' : 'Otvori u kartama'}
            onPress={() => { Linking.openURL(native).catch(() => Linking.openURL(links.google)); }} />
        </View>
        <View style={{ flex: 1 }}><Btn kind="ghost" title="Google Maps" onPress={() => Linking.openURL(url || links.google)} /></View>
      </View>
    </Card>
  );
}

/** Kartica "O turniru": lokacija i opis. */
export function About({ page, navigation, emptyHint }: {
  page: { page_md?: string | null; location_name?: string | null; location_url?: string | null };
  navigation: Nav; emptyHint: string;
}) {
  const empty = !page.page_md?.trim() && !page.location_name;
  return (
    <View style={{ gap: 12 }}>
      {!!page.location_name && <LocationCard name={page.location_name} url={page.location_url} />}
      {!!page.page_md?.trim() && <Card><RichText source={page.page_md} navigation={navigation} /></Card>}
      {empty && <Muted style={{ textAlign: 'center', padding: 24 }}>{emptyHint}</Muted>}
    </View>
  );
}
