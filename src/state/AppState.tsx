import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Me } from '@shared/types';
import { api, ApiError, clearToken, loadToken, saveToken, setSessionToken } from '@/api/client';
import { signInWithApple, signInWithGoogle } from '@/auth/social';
import { getPushToken, requestPermission } from '@/notify';

/** The session: who is signed in, and the ways in and out. */
interface AppState {
  ready: boolean;
  me: Me | null;
  setMe: (u: Me) => void;
  refreshMe: () => Promise<void>;
  socialLogin: (provider: 'google' | 'apple') => Promise<{ isNew: boolean } | null>;
  demoLogin: (userId: string) => Promise<void>;
  logout: () => Promise<void>;
  deleteAccount: () => Promise<void>;
}

const Ctx = createContext<AppState | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    (async () => {
      const t = await loadToken();
      if (t) {
        setSessionToken(t);
        try {
          setMe((await api.me()).user);
        } catch (e) {
          // Expired session: back to the sign-in. Offline: keep the token and try again later.
          if (e instanceof ApiError && e.status === 401) {
            await clearToken();
            setSessionToken(null);
          }
        }
      }
      setReady(true);
    })();
  }, []);

  /** After signing in: notifications on this phone (asks once). */
  const afterLogin = useCallback(async (token: string, user: Me) => {
    await saveToken(token);
    setSessionToken(token);
    setMe(user);
    try {
      await requestPermission('Runner');
      const push = await getPushToken('Runner');
      if (push) await api.registerPush(push);
    } catch {
      // Notifications are optional: the app also refreshes while open.
    }
  }, []);

  const value = useMemo<AppState>(() => ({
    ready,
    me,
    setMe,
    refreshMe: async () => setMe((await api.me()).user),
    socialLogin: async (provider) => {
      const r = provider === 'apple' ? await signInWithApple() : await signInWithGoogle();
      if (!r) return null;
      const s = await api.socialLogin(provider, r.idToken, r.name);
      await afterLogin(s.token, s.user);
      return { isNew: s.isNew };
    },
    demoLogin: async (userId) => {
      const s = await api.demoLogin(userId);
      await afterLogin(s.token, s.user);
    },
    logout: async () => {
      await api.logout().catch(() => {});
      await clearToken();
      setSessionToken(null);
      setMe(null);
    },
    deleteAccount: async () => {
      await api.deleteMe();
      await clearToken();
      setSessionToken(null);
      setMe(null);
    },
  }), [ready, me, afterLogin]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp fuori da AppStateProvider');
  return v;
}
