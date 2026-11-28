import { getAuthClient } from './auth';
import { isAuthRetryableFetchError } from '@supabase/supabase-js';
import { withRequestTimeout, RequestTimeoutError } from './request-timeout';

export class ApiRequestError extends Error {
  constructor(message: string, public readonly status: number, public readonly retryable: boolean) { super(message); }
}

export async function authorizedRequest<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  try { return await withRequestTimeout(async boundedSignal => {
  const client = await getAuthClient();
  const { data, error } = await client.auth.getSession();
  if (error && (isAuthRetryableFetchError(error) || !error.status || error.status >= 500)) throw new ApiRequestError('로그인 확인이 지연되고 있어요. 다시 시도해 주세요.', 503, true);
  if (error || !data.session) throw new Error('구글 계정으로 먼저 로그인해 주세요.');
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST', cache: 'no-store', signal: boundedSignal,
    headers: { Authorization: `Bearer ${data.session.access_token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) {
      const current = await client.auth.getSession();
      // A late rejection for a previous session must not sign out a newer login.
      if (current.data.session?.access_token === data.session.access_token) await client.auth.signOut({ scope: 'local' });
    }
    throw new ApiRequestError(result?.message || '정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.', response.status, result?.retryable !== false);
  }
  return result as T;
  }, 40_000, '연결이 지연되고 있어요. 다시 시도해 주세요.', signal); }
  catch (error) {
    if (error instanceof RequestTimeoutError) throw new ApiRequestError(error.message, 503, true);
    throw error;
  }
}
