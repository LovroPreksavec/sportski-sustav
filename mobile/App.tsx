import { useEffect } from 'react';
import { ActivityIndicator, Alert, Text, View } from 'react-native';
import { NavigationContainer, DefaultTheme, DarkTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { AuthProvider, useAuth } from './src/auth';
import { ThemeProvider, useTheme } from './src/theme';
import { startSync } from './src/offline';
import LoginScreen from './src/screens/LoginScreen';
import HomeScreen from './src/screens/HomeScreen';
import LeaguesScreen from './src/screens/LeaguesScreen';
import LeagueScreen from './src/screens/LeagueScreen';
import TeamScreen from './src/screens/TeamScreen';
import ApplyScreen from './src/screens/ApplyScreen';
import WatchScreen from './src/screens/WatchScreen';
import CheckInScreen from './src/screens/CheckInScreen';
import MatchesScreen from './src/screens/MatchesScreen';
import MatchScreen from './src/screens/MatchScreen';
import PlayerScreen from './src/screens/PlayerScreen';
import ResultScreen from './src/screens/ResultScreen';
import EquipmentScreen from './src/screens/EquipmentScreen';
import ProfileScreen from './src/screens/ProfileScreen';
import { Icon, type IconName } from './src/icons';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

const icon = (name: IconName) => ({ color, size }: { color: string; size: number }) => <Icon name={name} color={color} size={Math.min(size, 24)} />;

function Tabs() {
  const { user } = useAuth();
  // Obični korisnik ne može rezervirati termin, pa nema ni što prijaviti QR kodom – umjesto toga prati lige.
  const canCheckIn = user?.role !== 'viewer';
  return (
    <Tab.Navigator screenOptions={{ headerShown: true }}>
      <Tab.Screen name="Home" component={HomeScreen} options={{ title: 'Početna', tabBarIcon: icon('home') }} />
      {canCheckIn && <Tab.Screen name="CheckIn" component={CheckInScreen} options={{ title: 'Check-in', tabBarIcon: icon('qr') }} />}
      <Tab.Screen name="Leagues" component={LeaguesScreen} options={{ title: 'Lige', tabBarIcon: icon('trophy') }} />
      <Tab.Screen name="Matches" component={MatchesScreen} options={{ title: 'Utakmice', tabBarIcon: icon('ball') }} />
      <Tab.Screen name="Equipment" component={EquipmentScreen} options={{ title: 'Oprema', tabBarIcon: icon('toolbox') }} />
      <Tab.Screen name="Profile" component={ProfileScreen} options={{ title: 'Profil', tabBarIcon: icon('user') }} />
    </Tab.Navigator>
  );
}

function Root() {
  const { user, loading } = useAuth();
  const { p } = useTheme();

  // Automatska sinkronizacija offline unosa dok je korisnik prijavljen.
  useEffect(() => {
    if (!user) return;
    return startSync((r) => { if (r.rejected.length) Alert.alert('Neki unosi su odbijeni', r.rejected.join('\n')); });
  }, [user]);

  const navTheme = {
    ...(p.dark ? DarkTheme : DefaultTheme),
    colors: { ...(p.dark ? DarkTheme : DefaultTheme).colors, background: p.bg, card: p.surface, text: p.text, border: p.border, primary: p.accent },
  };
  if (loading) return <View style={{ flex: 1, justifyContent: 'center', backgroundColor: p.bg }}><ActivityIndicator color={p.accent} /></View>;
  return (
    <NavigationContainer theme={navTheme}>
      <StatusBar style={p.dark ? 'light' : 'dark'} />
      {user ? (
        <Stack.Navigator>
          <Stack.Screen name="Tabs" component={Tabs} options={{ headerShown: false }} />
          <Stack.Screen name="League" component={LeagueScreen} options={{ title: 'Liga' }} />
          <Stack.Screen name="Team" component={TeamScreen} options={{ title: 'Ekipa' }} />
          <Stack.Screen name="Apply" component={ApplyScreen} options={{ title: 'Prijava ekipe' }} />
          <Stack.Screen name="Match" component={MatchScreen} options={{ title: 'Utakmica' }} />
          <Stack.Screen name="Player" component={PlayerScreen} options={{ title: 'Igrač' }} />
          <Stack.Screen name="Result" component={ResultScreen} options={{ title: 'Unos rezultata' }} />
          <Stack.Screen name="Watch" component={WatchScreen} options={{ title: 'Prati termin' }} />
        </Stack.Navigator>
      ) : <LoginScreen />}
    </NavigationContainer>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AuthProvider><Root /></AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
