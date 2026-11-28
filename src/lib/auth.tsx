import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { createBoundedAuthFetch, withRequestTimeout } from './request-timeout';

type AuthState = { client: SupabaseClient | null; user: User | null; loading: boolean; error: string; retry: () => void; signIn: () => Promise<void>; signOut: () => Promise<void> };
const AuthContext = createContext<AuthState | null>(null);
let clientPromise: Promise<SupabaseClient> | undefined;
let initialization: Promise<{ client: SupabaseClient; user: User | null }> | undefined;

export function getAuthClient(): Promise<SupabaseClient> {
  return clientPromise ??= (async () => {
    const config = await withRequestTimeout(async signal => {
      const response = await fetch('/api/config', { cache: 'no-store', signal });
      if (!response.ok) throw new Error('로그인 연결을 준비하지 못했어요. 다시 연결해 주세요.');
      return response.json().catch(() => { throw new Error('로그인 연결을 준비하지 못했어요. 다시 연결해 주세요.'); });
    }, 8_000, '로그인 연결이 지연되고 있어요. 다시 연결해 주세요.');
    if (!config || typeof config.supabaseUrl !== 'string' || !config.supabaseUrl || typeof config.supabaseAnonKey !== 'string' || !config.supabaseAnonKey) throw new Error('로그인 연결 설정이 필요해요.');
    return createClient(config.supabaseUrl, config.supabaseAnonKey, { auth: {
      flowType: 'pkce', detectSessionInUrl: false, persistSession: true, autoRefreshToken: true,
      storageKey: 'yakbang.auth',
    }, global: { fetch: createBoundedAuthFetch() } });
  })().catch(error => { clientPromise = undefined; throw error instanceof TypeError ? new Error('로그인 연결을 준비하지 못했어요. 다시 연결해 주세요.') : error; });
}

// One promise prevents React StrictMode from consuming an OAuth code twice.
async function initialize() {
  return initialization ??= (async () => {
    const client = await getAuthClient();
    if (window.location.pathname === '/auth/callback') {
      const params = new URLSearchParams(window.location.search);
      const code = params.get('code');
      const failed = params.has('error') || new URLSearchParams(window.location.hash.slice(1)).has('error');
      // Remove the one-time code from history, even when exchange fails.
      let destination = '#home';
      try { const saved = sessionStorage.getItem('yakbang.returnTo'); if (saved && /^#(?:home|scan|questions|interactions|account|reminders)$/.test(saved)) destination = saved; sessionStorage.removeItem('yakbang.returnTo'); } catch { /* Default route remains safe. */ }
      history.replaceState({}, '', `/${destination}`);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      if (failed || !code) throw new Error('구글 로그인이 완료되지 않았어요. 다시 로그인해 주세요.');
      const { error } = await client.auth.exchangeCodeForSession(code);
      if (error) throw new Error('로그인 확인 시간이 지났거나 다른 브라우저에서 열렸어요. 다시 로그인해 주세요.');
    }
    const { data, error } = await client.auth.getSession();
    if (error) throw new Error('로그인 정보를 읽지 못했어요. 다시 로그인해 주세요.');
    return { client, user: data.session?.user ?? null };
  })().finally(() => { initialization = undefined; });
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [client, setClient] = useState<SupabaseClient | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;
    setLoading(true); setError('');
    const controller = new AbortController();
    withRequestTimeout(async () => {
      const ready = await getAuthClient();
      if (!active) return undefined;
      setClient(ready);
      // Subscribe before session recovery so a temporary failure cannot strand the UI.
      const { data } = ready.auth.onAuthStateChange((_event, session) => {
        if (!active) return;
        setUser(session?.user ?? null);
        if (session) { setError(''); setLoading(false); }
      });
      unsubscribe = () => data.subscription.unsubscribe();
      return initialize();
    }, 12_000, '로그인 확인이 지연되고 있어요. 다시 연결해 주세요.', controller.signal).then(result => { if (active && result) setUser(result.user); }).catch(err => {
      if (!active) return;
      setError(err instanceof Error ? err.message : '로그인 연결을 확인해 주세요.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); unsubscribe?.(); };
  }, [attempt]);
  const retry = () => setAttempt(value => value + 1);
  const signIn = async () => {
    setError('');
    try {
      const ready = client ?? await getAuthClient();
      try { sessionStorage.setItem('yakbang.returnTo', /^#(?:home|scan|questions|interactions|account|reminders)$/.test(window.location.hash) ? window.location.hash : '#home'); } catch { /* Login can continue without a return route. */ }
      const { error: failure } = await withRequestTimeout(() => ready.auth.signInWithOAuth({ provider: 'google', options: {
        redirectTo: `${window.location.origin}/auth/callback`, queryParams: { prompt: 'select_account' },
      } }), 12_000, '로그인 연결이 지연되고 있어요. 다시 시도해 주세요.');
      if (failure) throw failure;
    } catch { const message = '구글 로그인 화면을 열지 못했어요. 잠시 후 다시 시도해 주세요.'; setError(message); throw new Error(message); }
  };
  const signOut = async () => {
    setError('');
    if (!client) return;
    let failure;
    try { ({ error: failure } = await withRequestTimeout(() => client.auth.signOut({ scope: 'local' }), 12_000, '로그아웃 연결이 지연되고 있어요.')); }
    catch { setError('로그아웃하지 못했어요. 다시 시도해 주세요.'); return; }
    if (failure) { setError('로그아웃하지 못했어요. 다시 시도해 주세요.'); return; }
    setUser(null);
  };
  return <AuthContext.Provider value={{ client, user, loading, error, retry, signIn, signOut }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error('AuthProvider is required');
  return auth;
}
