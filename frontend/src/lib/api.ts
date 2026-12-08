import type { ApiErrorPayload, AuthSessionResponse, User } from '@/types/api';

const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3001/api/v1';

export class ApiError extends Error {
  readonly status: number;
  readonly details?: string | string[];

  constructor(message: string, status: number, details?: string | string[]) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

type SessionListener = (session: { accessToken: string | null; user: User | null; expired?: boolean }) => void;

let accessToken: string | null = null;
let refreshPromise: Promise<AuthSessionResponse | null> | null = null;
let sessionListener: SessionListener | null = null;

const authChannel =
  typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('syncspace-auth') : null;

if (authChannel) {
  authChannel.onmessage = (event: MessageEvent) => {
    const data = event.data as
      | { type: 'session'; accessToken: string; user: User }
      | { type: 'logout'; expired?: boolean }
      | undefined;

    if (!data) return;
    if (data.type === 'session') {
      accessToken = data.accessToken;
      sessionListener?.({ accessToken: data.accessToken, user: data.user });
    } else if (data.type === 'logout') {
      accessToken = null;
      sessionListener?.({ accessToken: null, user: null, expired: data.expired });
    }
  };
}

export function registerSessionListener(listener: SessionListener | null): void {
  sessionListener = listener;
}

export function setClientSession(token: string | null, user: User | null, broadcast = true): void {
  accessToken = token;
  if (broadcast && authChannel) {
    if (token && user) {
      authChannel.postMessage({ type: 'session', accessToken: token, user });
    } else {
      authChannel.postMessage({ type: 'logout', expired: false });
    }
  }
}

export function getAccessToken(): string | null {
  return accessToken;
}

async function performRawRefresh(): Promise<AuthSessionResponse | null> {
  const execute = async (): Promise<AuthSessionResponse | null> => {
    try {
      const response = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'X-Requested-With': 'SyncSpace',
        },
      });

      if (!response.ok) {
        accessToken = null;
        return null;
      }

      const data = (await response.json()) as AuthSessionResponse;
      setClientSession(data.accessToken, data.user, true);
      sessionListener?.({ accessToken: data.accessToken, user: data.user });
      return data;
    } catch {
      return null;
    }
  };

  // Serialize refresh calls across browser tabs when Web Locks API is available so
  // concurrent expired-token requests do not trigger backend refresh-token reuse detection.
  if (typeof navigator !== 'undefined' && 'locks' in navigator && navigator.locks) {
    return navigator.locks.request('syncspace_auth_refresh', async () => {
      return execute();
    });
  }

  return execute();
}

export async function refreshSessionSingleFlight(): Promise<AuthSessionResponse | null> {
  if (!refreshPromise) {
    refreshPromise = performRawRefresh().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  skipAuthRefresh?: boolean;
}

export async function apiFetch<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, skipAuthRefresh = false, headers: customHeaders, ...rest } = options;

  const buildHeaders = (token: string | null): HeadersInit => {
    const headers: Record<string, string> = {
      'X-Requested-With': 'SyncSpace',
      ...(customHeaders as Record<string, string> | undefined),
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    return headers;
  };

  const doFetch = (token: string | null) =>
    fetch(`${API_URL}${path}`, {
      ...rest,
      credentials: 'include',
      headers: buildHeaders(token),
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  let response = await doFetch(accessToken);

  const isAuthEndpoint =
    path.startsWith('/auth/login') ||
    path.startsWith('/auth/register') ||
    path.startsWith('/auth/refresh');

  if (response.status === 401 && !skipAuthRefresh && !isAuthEndpoint) {
    const hadSession = accessToken !== null;
    const refreshed = await refreshSessionSingleFlight();
    if (refreshed) {
      response = await doFetch(refreshed.accessToken);
    } else if (hadSession) {
      accessToken = null;
      sessionListener?.({ accessToken: null, user: null, expired: true });
      authChannel?.postMessage({ type: 'logout', expired: true });
    }
  }

  if (!response.ok) {
    let message = `Request failed with status ${response.status}`;
    let details: string | string[] | undefined;
    try {
      const payload = (await response.json()) as Partial<ApiErrorPayload>;
      if (Array.isArray(payload.message)) {
        details = payload.message;
        message = payload.message.join('. ');
      } else if (typeof payload.message === 'string') {
        message = payload.message;
        details = payload.message;
      }
    } catch {
      // Non-JSON error response.
    }
    throw new ApiError(message, response.status, details);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}
