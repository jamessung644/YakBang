export class RequestTimeoutError extends Error {
  constructor(message: string) { super(message); this.name = 'RequestTimeoutError'; }
}

/** Bounds the whole operation, including response bodies and SDK work that ignores cancellation. */
export function withRequestTimeout<T>(operation: (signal: AbortSignal) => Promise<T>, milliseconds: number, message: string, parentSignal?: AbortSignal | null): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const controller = new AbortController();
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true; clearTimeout(timer); parentSignal?.removeEventListener('abort', cancel); callback();
    };
    const cancel = () => finish(() => { controller.abort(); reject(new DOMException('Request cancelled', 'AbortError')); });
    const timer = setTimeout(() => finish(() => { controller.abort(); reject(new RequestTimeoutError(message)); }), milliseconds);
    if (parentSignal?.aborted) { cancel(); return; }
    parentSignal?.addEventListener('abort', cancel, { once: true });
    Promise.resolve().then(() => operation(controller.signal)).then(value => finish(() => resolve(value)), error => finish(() => reject(error)));
  });
}

/** Supabase treats 503 as retryable and preserves stored sessions during an outage. */
export function createBoundedAuthFetch(fetcher: typeof fetch = fetch, milliseconds = 8_000): typeof fetch {
  return async (input, init) => {
    try {
      return await withRequestTimeout(async signal => {
        const response = await fetcher(input, { ...init, signal });
        // A connection can stall after headers too. Return a fully consumed response.
        const body = await response.arrayBuffer();
        return new Response([204, 205, 304].includes(response.status) ? null : body, { status: response.status, statusText: response.statusText, headers: response.headers });
      }, milliseconds, '로그인 서버 연결이 지연되고 있어요.', init?.signal);
    } catch {
      return Response.json({ message: 'Authentication service temporarily unavailable' }, { status: 503 });
    }
  };
}
