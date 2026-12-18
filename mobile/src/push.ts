import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { post } from './api';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldPlaySound: true, shouldSetBadge: false, shouldShowBanner: true, shouldShowList: true }),
});

/**
 * Traži dozvolu, dohvaća Expo push token i šalje ga backendu.
 * Napomena: od SDK 53 push NE radi u Expo Go na Androidu – treba development build (`eas build --profile development`).
 */
export async function registerForPush(): Promise<string | null> {
  try {
    if (!Device.isDevice) return null; // emulatori nemaju push
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Obavijesti', importance: Notifications.AndroidImportance.MAX,
      });
    }
    let { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return null;
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) { console.warn('Nedostaje extra.eas.projectId u app.json (pokreni `eas init`).'); return null; }
    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    await post('/auth/push-token', { token });
    return token;
  } catch (e) {
    console.warn('Push registracija nije uspjela:', e);
    return null;
  }
}
