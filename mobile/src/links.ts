import { Linking } from 'react-native';

/**
 * Obavijesti i opis turnira vode na putanje web aplikacije (npr. /lige/<id>, /igre/<id>).
 * Ovdje se prevode u ekrane mobilne aplikacije; vanjske adrese otvara sustav.
 */
export function openLink(navigation: { navigate: (name: string, params?: object) => void }, link: string | null | undefined, token?: string) {
  if (!link) return;
  if (/^(https?:|mailto:|tel:)/i.test(link)) { void Linking.openURL(link); return; }
  const [path, query] = link.split('?');
  const t = token ?? new URLSearchParams(query ?? '').get('token') ?? undefined;
  let m: RegExpMatchArray | null;
  if ((m = /^\/lige\/([0-9a-f-]{36})/i.exec(path))) navigation.navigate('League', { league: { id: m[1], name: '' } });
  else if ((m = /^\/igre\/([0-9a-f-]{36})/i.exec(path))) navigation.navigate('Game', { gameId: m[1], token: t });
  else if ((m = /^\/ekipe\/([0-9a-f-]{36})/i.exec(path))) navigation.navigate('Team', { teamId: m[1] });
  else if (path.startsWith('/igre')) navigation.navigate('Tabs', { screen: 'Games' });
  else if (path.startsWith('/oprema')) navigation.navigate('Tabs', { screen: 'Equipment' });
  else if (path.startsWith('/lige')) navigation.navigate('Tabs', { screen: 'Leagues' });
  else navigation.navigate('Tabs', { screen: 'Home' });
}
