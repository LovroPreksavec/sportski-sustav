import Constants from 'expo-constants';

/**
 * Adresa API-ja. Redoslijed: EXPO_PUBLIC_API_URL -> host računala s Expo dev serverom -> emulator.
 * (Mobitel ne može koristiti "localhost" jer je to sam mobitel.)
 */
function resolveApiUrl(): string {
  if (process.env.EXPO_PUBLIC_API_URL) return process.env.EXPO_PUBLIC_API_URL.replace(/\/$/, '');
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  return host ? `http://${host}:4100` : 'http://10.0.2.2:4100';
}
export const API_URL = resolveApiUrl();
