import { createHash, randomInt, randomUUID } from 'node:crypto';
import { lessons } from '../src/data/content';
import { cardText, parseQuestionDrafts, QUIZ_QUESTION_COUNT, type QuestionDraft } from '../src/lib/quiz';
import type { GeneratedQuiz, Lesson } from '../src/types';
import { authorInstructions, formatProblem, reviewInstructions } from './quiz-pedagogy';
import { openaiStrictSchema, type QuizProvider } from './quiz-provider';
import { quizFrames, type Frame } from './quiz-frames';

export const DEFAULT_QUIZ_MODEL = 'gemini-3.8-flash';
export const DEFAULT_OPENAI_QUIZ_MODEL = 'gpt-6.2-sol';
const PROMPT_VERSION = '2026-11-29-v13';
const MAX_ATTEMPTS = 3;
const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export class QuizServiceError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 503, public readonly retryable = true) {
    super(message);
    this.name = 'QuizServiceError';
  }
}

const questionSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    prompt: { type: 'string', minLength: 8, maxLength: 120 },
    explanation: { type: 'string', minLength: 8, maxLength: 240 },
    misconception: { type: 'string', minLength: 8, maxLength: 200 },
    evidenceCardIndex: { type: 'integer', minimum: 0, maximum: 1 },
    evidenceQuote: { type: 'string', minLength: 8, maxLength: 240 },
  },
  required: ['prompt', 'explanation', 'misconception', 'evidenceCardIndex', 'evidenceQuote'],
};
function generationSchema(lesson: Lesson, provider: QuizProvider) {
  if (provider === 'openai') {
    // OpenAI rejects multi-line enum values. The model picks the card number and
    // the server attaches that card's exact text, so a quote cannot be altered.
    const { evidenceQuote: _quote, ...properties } = questionSchema.properties;
    return {
      type: 'object', additionalProperties: false,
      properties: { questions: { type: 'array', minItems: 0, maxItems: QUIZ_QUESTION_COUNT,
        items: { ...questionSchema, properties, required: questionSchema.required.filter(key => key !== 'evidenceQuote') } } },
      required: ['questions'],
    };
  }
  return {
    type: 'object', additionalProperties: false,
    properties: {
      questions: {
        type: 'array', minItems: 0, maxItems: QUIZ_QUESTION_COUNT,
        items: { ...questionSchema, properties: { ...questionSchema.properties,
          // The model must select an exact source passage, not reconstruct one.
          evidenceQuote: { ...questionSchema.properties.evidenceQuote, enum: lesson.cards.map((_, index) => cardText(lesson, index)) },
        } },
      },
    },
    required: ['questions'],
  };
}
const verificationSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    approved: { type: 'boolean' },
    questions: {
      type: 'array', minItems: QUIZ_QUESTION_COUNT, maxItems: QUIZ_QUESTION_COUNT,
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          index: { type: 'integer', enum: [0, 1] },
          grounded: { type: 'boolean' },
          unambiguous: { type: 'boolean' },
          answerCorrect: { type: 'boolean' },
          explanationSupported: { type: 'boolean' },
          wrongOptionActuallyWrong: { type: 'boolean' },
          learningTaskFits: { type: 'boolean' },
          safeChoices: { type: 'boolean' },
          reason: { type: 'string', maxLength: 300 },
        },
        required: ['index', 'grounded', 'unambiguous', 'answerCorrect', 'explanationSupported', 'wrongOptionActuallyWrong', 'learningTaskFits', 'safeChoices', 'reason'],
      },
    },
  },
  required: ['approved', 'questions'],
};

export function sourceDigest(lesson: Lesson): string {
  return createHash('sha256').update(JSON.stringify({ title: lesson.title, cards: lesson.cards, sources: lesson.sources })).digest('hex');
}

export function reorderOptions(question: QuestionDraft, reverse: boolean): QuestionDraft {
  return reverse ? { ...question, options: [...question.options].reverse(), answerIndex: 1 - question.answerIndex } : { ...question, options: [...question.options] };
}

function sourceMaterial(lesson: Lesson): string {
  return JSON.stringify({ title: lesson.title, cards: lesson.cards.map((card, index) => ({
    index, body: card.body, evidenceQuote: cardText(lesson, index),
  })), sources: lesson.sources });
}

function attachChoices(generated: unknown, lesson: Lesson, frames: Frame[], provider: QuizProvider): QuestionDraft[] | null {
  if (!object(generated) || !Array.isArray(generated.questions)) return null;
  const drafts = [];
  for (const item of generated.questions) {
    if (!object(item) || 'options' in item || 'answerIndex' in item
      || (item.evidenceCardIndex !== 0 && item.evidenceCardIndex !== 1)) return null;
    drafts.push({ ...item, ...(provider === 'openai' ? { evidenceQuote: cardText(lesson, item.evidenceCardIndex) } : {}), options: [...frames[item.evidenceCardIndex].choices], answerIndex: 0 });
  }
  return parseQuestionDrafts(drafts, lesson);
}

export function verificationPassed(value: unknown): boolean {
  if (!object(value) || value.approved !== true || !Array.isArray(value.questions) || value.questions.length !== QUIZ_QUESTION_COUNT) return false;
  const seen = new Set<number>();
  for (const question of value.questions) {
    if (!object(question) || (question.index !== 0 && question.index !== 1) || seen.has(question.index)
      || question.grounded !== true || question.unambiguous !== true || question.answerCorrect !== true
      || question.explanationSupported !== true || question.wrongOptionActuallyWrong !== true
      || question.learningTaskFits !== true || question.safeChoices !== true
      || typeof question.reason !== 'string' || question.reason.length > 300) return false;
    seen.add(question.index);
  }
  return true;
}

/** Which questions the reviewer rejected, with its failed checks and own words. An unusable review rejects both. */
function failedQuestions(review: unknown): Map<number, string> {
  const failed = new Map<number, string>();
  const rows = object(review) && Array.isArray(review.questions) ? review.questions.filter(object) : [];
  for (const row of rows) {
    const checks = Object.keys(row).filter(key => row[key] === false);
    if (checks.length && (row.index === 0 || row.index === 1)) failed.set(row.index, `${checks.join('+')} ${typeof row.reason === 'string' ? row.reason.slice(0, 300) : ''}`);
  }
  // Not approved without a named failure, or a malformed review: trust neither question.
  if (!failed.size) for (const index of [0, 1]) failed.set(index, 'unclear 검수 결과를 확인할 수 없습니다. 좁은 학습 목표를 다시 고르세요.');
  return failed;
}

interface ServiceOptions {
  provider?: QuizProvider;
  apiKey?: string;
  model?: string;
  fetch?: typeof fetch;
  now?: () => number;
}

/** Only curated lesson IDs enter this boundary; no user-supplied medical text is sent. */
export function createQuizService(options: ServiceOptions) {
  const provider = options.provider ?? 'gemini';
  const model = options.model || (provider === 'openai' ? DEFAULT_OPENAI_QUIZ_MODEL : DEFAULT_QUIZ_MODEL);
  const fetcher = options.fetch || fetch;
  const now = options.now || Date.now;
  const cache = new Map<string, GeneratedQuiz>();
  const inflight = new Map<string, Promise<GeneratedQuiz>>();
  const failures = new Map<string, number>();
  const started: number[] = [];
  const catalogue = new Map(lessons.map(lesson => [lesson.id, lesson]));

  function providerRequest(system: string, prompt: string, schema: object): Promise<Response> {
    const signal = AbortSignal.timeout(30_000);
    if (provider === 'openai') return fetcher('https://api.openai.com/v1/responses', {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${options.apiKey}` },
      body: JSON.stringify({
        model, instructions: system, input: prompt, store: false, max_output_tokens: 4096, reasoning: { effort: 'low' },
        text: { format: { type: 'json_schema', name: 'yakbang_quiz', strict: true, schema: openaiStrictSchema(schema) } },
      }),
    });
    return fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': options.apiKey! },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json', responseJsonSchema: schema, maxOutputTokens: 4096,
          ...(model.startsWith('gemini-3') ? { thinkingConfig: { thinkingLevel: 'low' } } : {}),
        },
      }),
    });
  }

  /** Only a finished text answer is accepted; refusals and cut-off answers are not. */
  function providerText(data: unknown): string {
    if (provider === 'openai') {
      if (!object(data) || data.status !== 'completed' || !Array.isArray(data.output)) throw new Error('Incomplete response');
      const content = data.output.filter(item => object(item) && item.type === 'message')
        .flatMap(item => Array.isArray(item.content) ? item.content as unknown[] : []);
      if (content.some(part => object(part) && part.type === 'refusal')) throw new Error('Refused');
      return content.filter(part => object(part) && part.type === 'output_text' && typeof part.text === 'string')
        .map(part => (part as { text: string }).text).join('');
    }
    if (!object(data) || !Array.isArray(data.candidates) || !object(data.candidates[0])) throw new Error('Invalid response');
    const candidate = data.candidates[0];
    if (candidate.finishReason !== 'STOP' || !object(candidate.content) || !Array.isArray(candidate.content.parts)) throw new Error('Incomplete response');
    return candidate.content.parts.filter(part => object(part) && part.thought !== true && typeof part.text === 'string')
      .map(part => (part as { text: string }).text).join('');
  }

  async function generateJson(system: string, prompt: string, schema: object): Promise<unknown> {
    let response: Response;
    try {
      response = await providerRequest(system, prompt, schema);
    } catch {
      throw new QuizServiceError('AI_UNAVAILABLE', 'AI 연결이 잠시 원활하지 않아요. 잠시 후 다시 시도해 주세요.');
    }
    // Never echo upstream bodies: they can contain infrastructure or account details.
    if (!response.ok) {
      // Short machine codes only: upstream messages can contain part of a key or account details.
      let code = '';
      try {
        const body: unknown = await response.clone().json();
        const error = object(body) && object(body.error) ? body.error : {};
        code = [error.type, error.code, error.param, error.status].map(value => typeof value === 'string' && /^[\w.[\]-]{1,80}$/.test(value) ? value : '-').join(' ');
      } catch { /* no readable body */ }
      console.error(`quiz provider error: ${provider} ${model} HTTP ${response.status} ${code}`);
      if (response.status === 429) throw new QuizServiceError('AI_BUSY', 'AI 요청이 잠시 몰렸어요. 조금 뒤 다시 시도해 주세요.', 429);
      if ([400, 401, 403, 404].includes(response.status)) throw new QuizServiceError('AI_NOT_CONFIGURED', '지금은 문제 기능을 사용할 수 없어요. 설명은 계속 읽을 수 있어요.', 503, false);
      throw new QuizServiceError('AI_UNAVAILABLE', 'AI 문제를 준비하지 못했어요. 잠시 후 다시 시도해 주세요.');
    }
    try {
      const output = providerText(await response.json());
      if (!output || output.length > 20_000) throw new Error('Invalid output size');
      return JSON.parse(output) as unknown;
    } catch {
      throw new QuizServiceError('AI_INVALID_OUTPUT', '문제 형식을 확인하지 못했어요. 다시 준비해 주세요.');
    }
  }

  /**
   * Up to three attempts. A question that passed stays; only a failed one is written again,
   * with the reason. Every delivered pair has passed the format check and the separate review.
   */
  async function generate(lesson: Lesson, digest: string, frames: Frame[]): Promise<GeneratedQuiz> {
    const material = sourceMaterial(lesson);
    const isPublic = catalogue.has(lesson.id);
    const kept = new Map<number, QuestionDraft>();
    let problems: string[] = [];
    let last: QuizServiceError = new QuizServiceError('QUIZ_NOT_GROUNDED', '학습 자료에 맞는 문제를 준비하지 못했어요.');
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const hint = problems.length ? `이전 결과가 검사를 통과하지 못했습니다. 보기는 바꿀 수 없으니 질문의 상황과 범위, 해설을 고치세요.\n${problems.join('\n')}\n` : '';
      problems = [];
      let generated: unknown;
      try {
        generated = await generateJson(
          authorInstructions,
          hint + '다음 카드로 두 문항의 질문과 피드백을 작성하세요.\n' + material
            + '\n카드별 고정 보기. 각 choices의 첫째가 정답, 둘째가 비교할 보기입니다.\n' + JSON.stringify(frames),
          generationSchema(lesson, provider),
        );
      } catch (error) {
        // Provider/network failures are never retried automatically.
        if (!(error instanceof QuizServiceError) || error.code !== 'AI_INVALID_OUTPUT') throw error;
        last = error; problems = ['정해진 형식으로 두 문항을 모두 작성하세요.'];
        continue;
      }
      const drafts = attachChoices(generated, lesson, frames, provider);
      if (!drafts) problems.push('카드 0과 1에 한 문항씩, 글자 수 제한을 지켜 작성하세요. 보기와 정답 번호는 출력하지 마세요.');
      for (const draft of drafts ?? []) {
        const index = draft.evidenceCardIndex;
        if (kept.has(index)) continue;
        const problem = formatProblem(draft, lesson);
        if (problem) problems.push(`카드 ${index}: ${problem}`); else kept.set(index, draft);
      }
      const questions = [...kept.values()].sort((a, b) => a.evidenceCardIndex - b.evidenceCardIndex);
      if (questions.length < QUIZ_QUESTION_COUNT) {
        last = new QuizServiceError('QUIZ_NOT_GROUNDED', '학습 자료에 맞는 문제를 준비하지 못했어요.');
        // The topic and the rule are logged; a person's medicine name is not.
        console.warn(`quiz format rejected: ${model} ${isPublic ? lesson.id : 'personal'} try${attempt} ${isPublic ? problems.join(' / ') : lesson.cards.map((card, index) => `${card.title}:${kept.has(index) ? 'ok' : 'x'}`).join(' ')}`);
        continue;
      }
      let review: unknown;
      try {
        review = await generateJson(reviewInstructions, '학습 자료\n' + material + '\n검수할 문항\n' + JSON.stringify(questions), verificationSchema);
      } catch (error) {
        if (!(error instanceof QuizServiceError) || error.code !== 'AI_INVALID_OUTPUT') throw error;
        last = error; continue;
      }
      if (verificationPassed(review)) {
        const id = `quiz-${randomUUID()}`;
        return { id, lessonId: lesson.id, generatedAt: new Date(now()).toISOString(), model, sourceDigest: digest,
          questions: questions.map((question, index) => ({ ...reorderOptions(question, randomInt(2) === 1), id: `${id}-q${index + 1}` })) };
      }
      const failed = failedQuestions(review);
      for (const [index, reason] of failed) { kept.delete(index); problems.push(`카드 ${index}: ${reason}`); }
      last = new QuizServiceError('QUIZ_REVIEW_FAILED', '학습 자료와 맞는지 재확인이 필요해요.');
      console.warn(`quiz review rejected: ${model} ${isPublic ? lesson.id : 'personal'} try${attempt} ${lesson.cards.map((card, index) => `${card.title}:${failed.get(index)?.split(' ')[0] ?? 'ok'}`).join(' ')}`
        + (isPublic ? ` ${JSON.stringify([...failed.values()])}` : ''));
    }
    throw last;
  }

  /** Server-only entry point. HTTP clients cannot submit lessons or source facts. */
  async function getQuizForLesson(sourceLesson: Lesson): Promise<GeneratedQuiz> {
      if (!sourceLesson || typeof sourceLesson.id !== 'string' || !/^[a-z0-9-]{1,64}$/.test(sourceLesson.id)
        || !Array.isArray(sourceLesson.cards) || sourceLesson.cards.length !== QUIZ_QUESTION_COUNT
        || sourceLesson.cards.some((card, index) => !card || typeof card.title !== 'string' || typeof card.body !== 'string'
          || typeof card.takeaway !== 'string' || card.body.trim().length < 8 || cardText(sourceLesson, index).length > 240)
        || !Array.isArray(sourceLesson.sources) || !sourceLesson.sources.length) {
        throw new QuizServiceError('LESSON_INSUFFICIENT', '확인 문제를 만들 만큼 짧고 분명한 학습 자료가 없어요.', 422, false);
      }
      const lesson = structuredClone(sourceLesson);
      const frames = quizFrames(lesson);
      if (!frames) throw new QuizServiceError('LESSON_INSUFFICIENT', '이 설명에서 확인할 수 있는 문제를 준비하지 못했어요. 약 설명을 다시 볼 수 있어요.', 422, false);
      if (!options.apiKey || !/^[a-z0-9][a-z0-9._-]{1,99}$/.test(model)) {
        throw new QuizServiceError('AI_NOT_CONFIGURED', '지금은 문제 기능을 사용할 수 없어요. 설명은 계속 읽을 수 있어요.', 503, false);
      }
      const digest = sourceDigest(lesson);
      const key = `${PROMPT_VERSION}:${model}:${lesson.id}:${digest}`;
      const saved = cache.get(key);
      if (saved) return structuredClone(saved);
      const existing = inflight.get(key);
      if (existing) return structuredClone(await existing);
      const timestamp = now();
      if (timestamp - (failures.get(key) ?? -Infinity) < 4_000) throw new QuizServiceError('RETRY_LATER', '잠시 기다린 뒤 문제를 다시 준비해 주세요.', 429);
      while (started.length && timestamp - started[0] >= 60_000) started.shift();
      if (inflight.size >= 2 || started.length >= 12) throw new QuizServiceError('AI_BUSY', '문제를 준비하고 있어요. 잠시 후 다시 시도해 주세요.', 429);
      started.push(timestamp);
      const pending = generate(lesson, digest, frames).then(result => {
        cache.set(key, result);
        failures.delete(key);
        return result;
      }).catch((error: unknown) => {
        failures.set(key, now());
        throw error;
      }).finally(() => { inflight.delete(key); });
      inflight.set(key, pending);
      return structuredClone(await pending);
  }
  return {
    async getQuiz(lessonId: string): Promise<GeneratedQuiz> {
      const lesson = catalogue.get(lessonId);
      if (!lesson) throw new QuizServiceError('LESSON_NOT_FOUND', '학습 주제를 찾지 못했어요. 목록에서 다시 선택해 주세요.', 404, false);
      return getQuizForLesson(lesson);
    },
    getQuizForLesson,
  };
}

/** The public catalogue middleware intentionally exposes only getQuiz(id). */
export type QuizService = Pick<ReturnType<typeof createQuizService>, 'getQuiz'>;
