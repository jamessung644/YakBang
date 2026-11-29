import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { createClient, isAuthRetryableFetchError } from '@supabase/supabase-js';
import { createCatalogService } from './catalog-service';
import { createMedicineService } from './medicine-service';
import { createPhotoService } from './photo-service';
import { createMyMedicinesService } from './my-medicines-service';
import { createPersonalLearningService } from './personal-learning-service';
import type { QuizProviderConfig } from './quiz-provider';
import { createQuizService } from './quiz-service';

type Config = { supabaseUrl?: string; supabaseAnonKey?: string; mfdsApiKey?: string; visionApiKey?: string; quiz?: QuizProviderConfig };
type Dependencies = {
  verifyToken: (token: string) => Promise<{ id: string; google: boolean } | null>;
  catalog: ReturnType<typeof createCatalogService>;
  medicine: ReturnType<typeof createMedicineService>;
  photo: ReturnType<typeof createPhotoService>;
  myMedicines?: ReturnType<typeof createMyMedicinesService>;
  personalLearning?: ReturnType<typeof createPersonalLearningService>;
};
class RequestError extends Error { constructor(public status: number, public code: string, message: string) { super(message); } }
const authUnavailable = () => new RequestError(503, 'AUTH_UNAVAILABLE', '로그인 상태를 확인하는 연결이 잠시 지연되고 있어요. 잠시 후 다시 시도해 주세요.');

export function createAuthVerifier(config: Pick<Config, 'supabaseUrl' | 'supabaseAnonKey'>, fetchImpl: typeof fetch = fetch): Dependencies['verifyToken'] {
  if (!config.supabaseUrl || !config.supabaseAnonKey) return async () => null;
  const auth = createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input, init) => {
      try {
        return await fetchImpl(input, { ...init, signal: AbortSignal.timeout(8_000) });
      } catch {
        // Convert network failures to a safe response before the SDK can log raw
        // transport details. An outage must not erase a valid browser session.
        return Response.json({ message: 'Authentication service unavailable' }, { status: 503 });
      }
    } },
  });
  return async token => {
    let result: Awaited<ReturnType<typeof auth.auth.getUser>>;
    try { result = await auth.auth.getUser(token); } catch { throw authUnavailable(); }
    const { data, error } = result;
    if (error) {
      if (isAuthRetryableFetchError(error) || error.status === 429 || !error.status || error.status >= 500) throw authUnavailable();
      if (error.status === 401 || error.status === 403 || ['bad_jwt', 'session_not_found', 'user_not_found', 'user_banned'].includes(error.code ?? '')) return null;
      throw authUnavailable();
    }
    if (!data.user || typeof data.user.id !== 'string' || !data.user.id) throw authUnavailable();
    const google = data.user.identities?.some(identity => identity.provider === 'google') === true
      || data.user.app_metadata?.provider === 'google';
    return { id: data.user.id, google };
  };
}

const reply = (response: ServerResponse, status: number, body: unknown) => {
  if (response.destroyed) return;
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
  response.end(JSON.stringify(body));
};
async function photoBody(request: IncomingMessage): Promise<{ imageBase64: string; mimeType: string }> {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') throw new RequestError(415, 'INVALID_BODY', '사진 형식을 확인해 주세요.');
  const max = 4.1 * 1024 * 1024;
  if (Number(request.headers['content-length']) > max) throw new RequestError(413, 'IMAGE_TOO_LARGE', '사진은 3MB 이하로 올려 주세요.');
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); size += buffer.length;
    if (size > max) throw new RequestError(413, 'IMAGE_TOO_LARGE', '사진은 3MB 이하로 올려 주세요.');
    chunks.push(buffer);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new RequestError(400, 'INVALID_BODY', '사진을 다시 선택해 주세요.'); }
  if (!body || typeof body.imageBase64 !== 'string' || typeof body.mimeType !== 'string' || Object.keys(body).some(k => !['imageBase64', 'mimeType'].includes(k))) throw new RequestError(400, 'INVALID_BODY', '사진을 다시 선택해 주세요.');
  return body;
}

async function itemBody(request: IncomingMessage): Promise<string> {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') throw new RequestError(415, 'INVALID_BODY', '약을 다시 선택해 주세요.');
  let body = ''; let size = 0;
  for await (const chunk of request) {
    size += Buffer.byteLength(chunk);
    if (size > 1024) throw new RequestError(413, 'BODY_TOO_LARGE', '약을 하나씩 선택해 주세요.');
    body += chunk.toString();
  }
  let value;
  try { value = JSON.parse(body); } catch { throw new RequestError(400, 'INVALID_BODY', '약을 다시 선택해 주세요.'); }
  if (!value || Object.keys(value).length !== 1 || typeof value.itemSeq !== 'string' || !/^\d{6,12}$/.test(value.itemSeq)) throw new RequestError(400, 'INVALID_BODY', '검색 결과에서 정확한 약을 선택해 주세요.');
  return value.itemSeq;
}

async function planBody(request: IncomingMessage): Promise<{ itemSeq: string; plan: unknown }> {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') throw new RequestError(415, 'INVALID_BODY', '복용 설정을 다시 확인해 주세요.');
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); size += buffer.length;
    if (size > 4096) throw new RequestError(413, 'BODY_TOO_LARGE', '복용 설정이 너무 커요.');
    chunks.push(buffer);
  }
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new RequestError(400, 'INVALID_BODY', '복용 설정을 다시 확인해 주세요.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 2 || !Object.prototype.hasOwnProperty.call(value, 'plan') || typeof value.itemSeq !== 'string' || !/^\d{6,12}$/.test(value.itemSeq)) throw new RequestError(400, 'INVALID_BODY', '내 약의 복용 설정을 다시 확인해 주세요.');
  return value;
}

export function createYakbangMiddleware(config: Config, dependencies?: Dependencies) {
  const ready = Boolean(config.supabaseUrl && config.supabaseAnonKey);
  const medicineService = createMedicineService({ apiKey: config.mfdsApiKey ?? '' });
  const services: Dependencies = dependencies ?? {
    verifyToken: createAuthVerifier(config),
    catalog: createCatalogService({ supabaseUrl: config.supabaseUrl ?? '', anonKey: config.supabaseAnonKey ?? '' }),
    medicine: medicineService,
    photo: createPhotoService({ apiKey: config.visionApiKey ?? '' }),
    myMedicines: createMyMedicinesService({ supabaseUrl: config.supabaseUrl ?? '', anonKey: config.supabaseAnonKey ?? '' }),
    personalLearning: createPersonalLearningService({ medicineService, quizService: createQuizService(config.quiz ?? {}) }),
  };
  const budgets = new Map<string, { start: number; count: number; photos: number }>();
  const activePhotos = new Set<string>();
  const routes = new Set(['/api/config', '/api/medicines/search', '/api/medicines/detail', '/api/catalog/foods', '/api/catalog/food', '/api/catalog/ingredients', '/api/catalog/interactions', '/api/photo', '/api/my-medicines', '/api/my-medicines/remove', '/api/my-medicines/learned', '/api/my-medicines/plan', '/api/my-learning', '/api/my-learning/quiz']);
  return async (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    const url = new URL(request.url ?? '/', 'http://yakbang.local');
    if (!routes.has(url.pathname)) { next(); return; }
    let photoUser: string | undefined;
    try {
      const methods = url.pathname === '/api/my-medicines' ? ['GET', 'POST'] : ['/api/photo', '/api/my-medicines/remove', '/api/my-medicines/learned', '/api/my-medicines/plan', '/api/my-learning/quiz'].includes(url.pathname) ? ['POST'] : ['GET'];
      if (!methods.includes(request.method ?? '')) { response.setHeader('Allow', methods.join(', ')); throw new RequestError(405, 'METHOD_NOT_ALLOWED', '앱 화면에서 다시 요청해 주세요.'); }
      if (request.headers.origin && new URL(request.headers.origin).host !== request.headers.host || request.headers['sec-fetch-site'] === 'cross-site') throw new RequestError(403, 'INVALID_ORIGIN', '약방 화면에서 다시 시도해 주세요.');
      if (!ready && !dependencies) throw new RequestError(503, 'NOT_CONFIGURED', '로그인 연결 설정을 확인하고 있어요.');
      if (url.pathname === '/api/config') { reply(response, 200, { supabaseUrl: config.supabaseUrl, supabaseAnonKey: config.supabaseAnonKey }); return; }
      const match = /^Bearer ([A-Za-z0-9._-]{20,8192})$/.exec(request.headers.authorization ?? '');
      if (!match) throw new RequestError(401, 'LOGIN_REQUIRED', '구글 계정으로 먼저 로그인해 주세요.');
      const user = await services.verifyToken(match[1]);
      if (!user) throw new RequestError(401, 'SESSION_EXPIRED', '로그인 시간이 지났어요. 다시 로그인해 주세요.');
      if (!user.google) throw new RequestError(403, 'GOOGLE_REQUIRED', '구글 계정으로 로그인해 주세요.');
      const now = Date.now();
      for (const [key, value] of budgets) if (now - value.start > 60_000) budgets.delete(key);
      const budget = budgets.get(user.id) ?? { start: now, count: 0, photos: 0 };
      budget.count++; budgets.set(user.id, budget);
      if (budget.count > 60) throw new RequestError(429, 'RATE_LIMIT', '요청이 많아요. 1분 뒤 다시 시도해 주세요.');
      const q = url.searchParams.get('q') ?? '';
      const token = match[1];
      let result: unknown;
      switch (url.pathname) {
        case '/api/my-medicines': {
          if (!services.myMedicines) throw new Error('not configured');
          if (request.method === 'GET') result = await services.myMedicines.list(user.id, token);
          else {
            const itemSeq = await itemBody(request);
            const detail = await services.medicine.detail(itemSeq);
            result = await services.myMedicines.add(user.id, detail, token);
          }
          break;
        }
        case '/api/my-medicines/remove':
          if (!services.myMedicines) throw new Error('not configured');
          result = { removed: await services.myMedicines.remove(user.id, await itemBody(request), token) }; break;
        case '/api/my-medicines/learned':
          if (!services.myMedicines) throw new Error('not configured');
          result = await services.myMedicines.markLearned(user.id, await itemBody(request), token); break;
        case '/api/my-medicines/plan': {
          if (!services.myMedicines) throw new Error('not configured');
          const body = await planBody(request);
          result = await services.myMedicines.savePlan(user.id, body.itemSeq, body.plan, token); break;
        }
        case '/api/my-learning':
        case '/api/my-learning/quiz': {
          if (!services.myMedicines || !services.personalLearning) throw new Error('not configured');
          const itemSeq = request.method === 'POST' ? await itemBody(request) : url.searchParams.get('itemSeq') ?? '';
          if (!await services.myMedicines.has(user.id, itemSeq, token)) throw new RequestError(404, 'MEDICINE_NOT_REGISTERED', '먼저 복용 중인 약을 내 약 목록에 등록해 주세요.');
          result = url.pathname === '/api/my-learning' ? await services.personalLearning.getLesson(itemSeq) : await services.personalLearning.getQuiz(itemSeq); break;
        }
        case '/api/medicines/search': result = await services.medicine.search(q); break;
        case '/api/medicines/detail': result = await services.medicine.detail(url.searchParams.get('id') ?? ''); break;
        case '/api/catalog/foods': result = await services.catalog.searchFoods(q, token); break;
        case '/api/catalog/ingredients': result = await services.catalog.searchIngredients(q, token); break;
        case '/api/catalog/food': {
          const kind = url.searchParams.get('kind');
          if (kind !== 'food' && kind !== 'supplement') throw new RequestError(400, 'INVALID_KIND', '음식이나 영양제를 다시 선택해 주세요.');
          result = await services.catalog.getFoodDetail(url.searchParams.get('id') ?? '', kind, token); break;
        }
        case '/api/catalog/interactions': result = await services.catalog.getInteractions(url.searchParams.get('ingredient') ?? '', url.searchParams.get('food') ?? '', token); break;
        case '/api/photo':
          if (++budget.photos > 6 || activePhotos.has(user.id)) throw new RequestError(429, 'PHOTO_LIMIT', '사진을 읽고 있어요. 잠시 후 다시 시도해 주세요.');
          activePhotos.add(user.id); photoUser = user.id;
          result = await services.photo.recognize(await photoBody(request)); break;
      }
      reply(response, 200, result);
    } catch (error) {
      if (error instanceof Error && 'status' in error && typeof error.status === 'number' && 'code' in error) reply(response, error.status, { code: error.code, message: error.message, ...('retryable' in error ? { retryable: error.retryable } : {}) });
      else reply(response, 503, { code: 'SERVICE_UNAVAILABLE', message: '정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.' });
    } finally { if (photoUser) activePhotos.delete(photoUser); }
  };
}

export function yakbangApiPlugin(config: Config): Plugin {
  const middleware = createYakbangMiddleware(config);
  return { name: 'yakbang-api', configureServer(server) { server.middlewares.use(middleware); }, configurePreviewServer(server) { server.middlewares.use(middleware); } };
}
