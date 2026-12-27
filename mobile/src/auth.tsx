import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { get, loadToken, post, setToken, setUnauthorizedHandler, NetworkError, type CaptchaAnswer, type User } from './api';
import { registerForPush } from './push';

interface AuthState {
  user: User | null; loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  /** Registracija ne prijavljuje: prvo treba potvrditi email (poveznica iz maila). */
  register: (email: string, name: string, password: string, captcha: CaptchaAnswer) => Promise<{ email: string }>;
  /** Osvježi prijavljenog korisnika (npr. nakon promjene postavki). */
  setCurrentUser: (u: User) => void;
  logout: () => Promise<void>;
}
const Ctx = createContext<AuthState>(null!);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const logout = useCallback(async () => {
    await post('/auth/push-token', { token: null }).catch(() => undefined);
    await setToken(null); setUser(null);
  }, []);
  useEffect(() => { setUnauthorizedHandler(() => { void setToken(null); setUser(null); }); }, []);

  useEffect(() => {
    (async () => {
      if (await loadToken()) {
        try { setUser(await get<User>('/auth/me')); }
        catch (e) { if (!(e instanceof NetworkError)) await setToken(null); }
      }
      setLoading(false);
    })();
  }, []);
  useEffect(() => { if (user) void registerForPush(); }, [user]);

  return (
    <Ctx.Provider value={{
      user, loading, logout,
      login: async (email, password) => {
        const r = await post<{ token: string; user: User }>('/auth/login', { email, password });
        await setToken(r.token); setUser(r.user);
      },
      register: (email, name, password, captcha) => post('/auth/register', { email, name, password, ...captcha }),
      setCurrentUser: setUser,
    }}>{children}</Ctx.Provider>
  );
}
