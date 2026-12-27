import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { get, post, setToken, setUnauthorizedHandler, type CaptchaAnswer, type User } from './api';

interface AuthState {
  user: User | null; loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, name: string, password: string, captcha: CaptchaAnswer) => Promise<{ email: string }>;
  /** Prijava gotovim tokenom (npr. nakon potvrde emaila). */
  acceptSession: (r: { token: string; user: User }) => void;
  /** Osvježi prijavljenog korisnika (npr. nakon promjene postavki). */
  setCurrentUser: (u: User) => void;
  logout: () => void;
}
const Ctx = createContext<AuthState>(null!);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(!!localStorage.getItem('token'));

  const logout = useCallback(() => { setToken(null); setUser(null); }, []);
  useEffect(() => { setUnauthorizedHandler(logout); }, [logout]);
  useEffect(() => {
    if (!localStorage.getItem('token')) return;
    get<User>('/auth/me').then(setUser).catch(() => setToken(null)).finally(() => setLoading(false));
  }, []);

  const finish = (r: { token: string; user: User }) => { setToken(r.token); setUser(r.user); };
  return (
    <Ctx.Provider value={{
      user, loading, logout,
      login: async (email, password) => finish(await post('/auth/login', { email, password })),
      register: (email, name, password, captcha) => post('/auth/register', { email, name, password, ...captcha }),
      acceptSession: finish,
      setCurrentUser: setUser,
    }}>{children}</Ctx.Provider>
  );
}
