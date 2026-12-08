import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  apiFetch,
  refreshSessionSingleFlight,
  registerSessionListener,
  setClientSession,
} from '@/lib/api';
import type { AuthSessionResponse, User } from '@/types/api';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  sessionExpired: boolean;
  clearSessionExpired: () => void;
  login: (email: string, password: string) => Promise<User>;
  register: (name: string, email: string, password: string) => Promise<User>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  refreshSession: () => Promise<boolean>;
  setUser: (user: User | null) => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [sessionExpired, setSessionExpired] = useState<boolean>(false);

  useEffect(() => {
    registerSessionListener((session) => {
      setUser(session.user);
      if (session.expired) {
        setSessionExpired(true);
      } else if (session.user) {
        setSessionExpired(false);
      }
    });

    return () => registerSessionListener(null);
  }, []);

  useEffect(() => {
    let active = true;
    refreshSessionSingleFlight()
      .then((session) => {
        if (!active) return;
        if (session) {
          setUser(session.user);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const clearSessionExpired = useCallback(() => setSessionExpired(false), []);

  const login = useCallback(async (email: string, password: string): Promise<User> => {
    const session = await apiFetch<AuthSessionResponse>('/auth/login', {
      method: 'POST',
      body: { email, password },
      skipAuthRefresh: true,
    });
    setClientSession(session.accessToken, session.user, true);
    setUser(session.user);
    setSessionExpired(false);
    return session.user;
  }, []);

  const register = useCallback(
    async (name: string, email: string, password: string): Promise<User> => {
      const session = await apiFetch<AuthSessionResponse>('/auth/register', {
        method: 'POST',
        body: { name, email, password },
        skipAuthRefresh: true,
      });
      setClientSession(session.accessToken, session.user, true);
      setUser(session.user);
      setSessionExpired(false);
      return session.user;
    },
    [],
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      await apiFetch('/auth/logout', { method: 'POST', skipAuthRefresh: true });
    } finally {
      setClientSession(null, null, true);
      setUser(null);
      setSessionExpired(false);
    }
  }, []);

  const logoutAll = useCallback(async (): Promise<void> => {
    try {
      await apiFetch('/auth/logout-all', { method: 'POST' });
    } finally {
      setClientSession(null, null, true);
      setUser(null);
      setSessionExpired(false);
    }
  }, []);

  const refreshProfile = useCallback(async (): Promise<void> => {
    const me = await apiFetch<User>('/users/me');
    setUser(me);
  }, []);

  const refreshSession = useCallback(async (): Promise<boolean> => {
    const session = await refreshSessionSingleFlight();
    if (session) {
      setUser(session.user);
      setSessionExpired(false);
      return true;
    }
    return false;
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        sessionExpired,
        clearSessionExpired,
        login,
        register,
        logout,
        logoutAll,
        refreshProfile,
        refreshSession,
        setUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
