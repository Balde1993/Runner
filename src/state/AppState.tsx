import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState as RNAppState } from 'react-native';
import type { Me } from '@shared/types';
import { api, ApiError, clearToken, loadToken, saveToken, setSessionToken } from '@/api/client';
import { signInWithApple, signInWithGoogle } from '@/auth/social';
import { getPushToken, notifyNow, requestPermission } from '@/notify';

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
  // True once this phone gets push from the server; otherwise notifications come from polling.
  const pushActive = useRef(false);

  const registerPush = useCallback(async () => {
    const push = await getPushToken('Runner');
    if (push) {
      await api.registerPush(push);
      pushActive.current = true;
    }
  }, []);

  /**
   * While the app is open, new notifications are fetched every few seconds and, if push can't reach
   * this phone (Expo Go on Android, project not yet on EAS), shown as local notifications.
   */
  const meId = me?.id;
  useEffect(() => {
    if (!meId) return;
    let lastId: number | null = null;
    let running = false;
    const tick = async () => {
      if (running || RNAppState.currentState !== 'active') return;
      running = true;
      try {
        if (lastId === null) {
          lastId = (await api.notifications()).lastId;
        } else {
          const r = await api.notifications(lastId);
          lastId = r.lastId;
          if (!pushActive.current) for (const n of r.notifications) await notifyNow(n.title, n.body, n.url);
        }
      } catch {
        // Offline or signed out: try again at the next tick.
      } finally {
        running = false;
      }
    };
    tick();
    const iv = setInterval(tick, 8000);
    return () => clearInterval(iv);
  }, [meId]);

  useEffect(() => {
    (async () => {
      const t = await loadToken();
      if (t) {
        setSessionToken(t);
        try {
          setMe((await api.me()).user);
          registerPush().catch(() => {});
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
  }, [registerPush]);

  /** After signing in: notifications on this phone (asks once). */
  const afterLogin = useCallback(async (token: string, user: Me) => {
    await saveToken(token);
    setSessionToken(token);
    setMe(user);
    try {
      await requestPermission('Runner');
      await registerPush();
    } catch {
      // Notifications are optional: the app also refreshes while open.
    }
  }, [registerPush]);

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
      pushActive.current = false;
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
