import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import type { QuizProviderConfig } from './quiz-provider';
import { createQuizService, QuizServiceError, type QuizService } from './quiz-service';

function reply(response: ServerResponse, status: number, body: unknown): void {
  if (response.destroyed) return;
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(JSON.stringify(body));
}

async function parseBody(request: IncomingMessage): Promise<string> {
  if ((request.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new QuizServiceError('INVALID_REQUEST', '요청 형식을 확인해 주세요.', 415, false);
  }
  if (Number(request.headers['content-length']) > 1024) throw new QuizServiceError('INVALID_REQUEST', '요청이 너무 커요.', 413, false);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 1024) throw new QuizServiceError('INVALID_REQUEST', '요청이 너무 커요.', 413, false);
    chunks.push(buffer);
  }
  let body: unknown;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new QuizServiceError('INVALID_REQUEST', '요청 형식을 확인해 주세요.', 400, false); }
  if (typeof body !== 'object' || body === null || Array.isArray(body) || Object.keys(body).length !== 1
    || !('lessonId' in body) || typeof body.lessonId !== 'string' || !/^[a-z0-9-]{1,64}$/.test(body.lessonId)) {
    throw new QuizServiceError('INVALID_REQUEST', '학습 주제를 다시 선택해 주세요.', 400, false);
  }
  return body.lessonId;
}

/** Client address for rate limiting. On Vercel the edge sets x-real-ip; locally it is the socket address. */
export function clientAddress(request: IncomingMessage): string {
  const real = request.headers['x-real-ip'];
  if (typeof real === 'string' && real) return real;
  const forwarded = request.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded) return forwarded.split(',')[0].trim();
  return request.socket.remoteAddress ?? 'unknown';
}

export type QuizRateLimit = { limit: number; windowMs: number };

/**
 * The public sample quiz needs no login, so it is limited per client address.
 * The counter lives in memory: on serverless hosting it is per function instance, not global.
 */
export function createQuizMiddleware(service: QuizService, rateLimit: QuizRateLimit = { limit: 12, windowMs: 60_000 }) {
  const budgets = new Map<string, { start: number; count: number }>();
  return async (request: IncomingMessage, response: ServerResponse, next: () => void): Promise<void> => {
    if (request.url?.split('?')[0] !== '/api/quiz') { next(); return; }
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'POST');
      reply(response, 405, { code: 'METHOD_NOT_ALLOWED', message: '문제 요청 형식을 확인해 주세요.', retryable: false });
      return;
    }
    try {
      // No cross-origin quota spending from an unrelated browser page.
      if (request.headers.origin) {
        let validOrigin = false;
        try { const origin = new URL(request.headers.origin); validOrigin = origin.host === request.headers.host && ['http:', 'https:'].includes(origin.protocol); } catch { /* reject */ }
        if (!validOrigin) throw new QuizServiceError('INVALID_ORIGIN', '앱 화면에서 다시 시도해 주세요.', 403, false);
      }
      if (request.headers['sec-fetch-site'] === 'cross-site') throw new QuizServiceError('INVALID_ORIGIN', '앱 화면에서 다시 시도해 주세요.', 403, false);
      const lessonId = await parseBody(request);
      const now = Date.now();
      for (const [key, value] of budgets) if (now - value.start > rateLimit.windowMs) budgets.delete(key);
      const address = clientAddress(request);
      const budget = budgets.get(address) ?? { start: now, count: 0 };
      budget.count++; budgets.set(address, budget);
      if (budget.count > rateLimit.limit) {
        response.setHeader('Retry-After', String(Math.ceil((budget.start + rateLimit.windowMs - now) / 1000)));
        throw new QuizServiceError('RATE_LIMIT', '문제를 너무 자주 요청했어요. 1분 뒤 다시 시도해 주세요.', 429, true);
      }
      const quiz = await service.getQuiz(lessonId);
      reply(response, 200, quiz);
    } catch (error) {
      if (error instanceof QuizServiceError) reply(response, error.status, { code: error.code, message: error.message, retryable: error.retryable });
      else reply(response, 503, { code: 'AI_UNAVAILABLE', message: '문제를 준비하지 못했어요. 잠시 후 다시 시도해 주세요.', retryable: true });
    }
  };
}

export function quizApiPlugin(config: QuizProviderConfig): Plugin {
  const middleware = createQuizMiddleware(createQuizService(config));
  return {
    name: 'pillosuffer-local-quiz-api',
    configureServer(server) { server.middlewares.use(middleware); },
    configurePreviewServer(server) { server.middlewares.use(middleware); },
  };
}
