import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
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

export function createQuizMiddleware(service: QuizService) {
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
      const quiz = await service.getQuiz(lessonId);
      reply(response, 200, quiz);
    } catch (error) {
      if (error instanceof QuizServiceError) reply(response, error.status, { code: error.code, message: error.message, retryable: error.retryable });
      else reply(response, 503, { code: 'AI_UNAVAILABLE', message: '문제를 준비하지 못했어요. 잠시 후 다시 시도해 주세요.', retryable: true });
    }
  };
}

export function quizApiPlugin(config: { apiKey?: string; model?: string }): Plugin {
  const middleware = createQuizMiddleware(createQuizService(config));
  return {
    name: 'pillosuffer-local-quiz-api',
    configureServer(server) { server.middlewares.use(middleware); },
    configurePreviewServer(server) { server.middlewares.use(middleware); },
  };
}
