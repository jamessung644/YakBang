import type { IncomingMessage, ServerResponse } from 'node:http';
import { createQuizMiddleware } from './quiz-api';
import { createQuizService } from './quiz-service';
import { createYakbangMiddleware } from './yakbang-api';

type Env = Record<string, string | undefined>;
type Middleware = (request: IncomingMessage, response: ServerResponse, next: () => void) => unknown;

/** Query key used by the Vercel route to carry the original /api/* path into the single function. */
export const ROUTED_PATH_PARAM = '__yakbang_path';

/**
 * Restore the original request path when a platform rewrite sends every /api/* request to one function.
 * Only a safe relative API path is accepted; everything else is left untouched and falls through to 404.
 */
export function restoreRoutedUrl(rawUrl: string | undefined): string {
  const url = new URL(rawUrl ?? '/', 'http://yakbang.local');
  const routed = url.searchParams.get(ROUTED_PATH_PARAM);
  if (routed === null) return rawUrl ?? '/';
  url.searchParams.delete(ROUTED_PATH_PARAM);
  if (!/^[a-z0-9/-]{1,128}$/.test(routed) || routed.includes('//')) return '/api/__invalid';
  const query = url.searchParams.toString();
  return `/api/${routed.replace(/^\/+/, '')}${query ? `?${query}` : ''}`;
}

/**
 * One request handler for every server API, shared by the Vite dev/preview server and the
 * Vercel function. Secrets come only from the given environment and stay on the server.
 */
export function createApiHandler(env: Env) {
  const middlewares: Middleware[] = [
    createQuizMiddleware(createQuizService({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_QUIZ_MODEL })),
    createYakbangMiddleware({
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      supabaseAnonKey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      mfdsApiKey: env.MFDS_API_KEY,
      visionApiKey: env.GOOGLE_VISION_API_KEY,
      geminiApiKey: env.GEMINI_API_KEY,
      quizModel: env.GEMINI_QUIZ_MODEL,
    }),
  ];
  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    request.url = restoreRoutedUrl(request.url);
    for (const middleware of middlewares) {
      let passed = false;
      await middleware(request, response, () => { passed = true; });
      if (!passed) return;
    }
    if (response.destroyed || response.headersSent) return;
    response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    response.end(JSON.stringify({ code: 'NOT_FOUND', message: '요청한 기능을 찾지 못했어요.' }));
  };
}
