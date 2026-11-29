import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lessons } from '../src/data/content';
import { cardText } from '../src/lib/quiz';
import { openaiStrictSchema, quizProviderConfig } from '../server/quiz-provider';
import { createQuizService, DEFAULT_OPENAI_QUIZ_MODEL, QuizServiceError } from '../server/quiz-service';

const lesson = lessons[0];
const drafts = lesson.cards.map((card, index) => ({
  prompt: index === 0 ? '심바스타틴을 먹는 분에게 자몽주스 주의 안내는 언제 해당할까요?' : '펙소페나딘 안내를 다시 읽고 있어요. 자몽은 이 약에 어떤 영향을 줄 수 있을까요?',
  explanation: card.body, misconception: '공식 안내의 내용을 다시 확인해 주세요.', evidenceCardIndex: index, evidenceQuote: cardText(lesson, index),
}));
const approved = { approved: true, questions: [0, 1].map(index => ({ index, grounded: true, unambiguous: true, answerCorrect: true, explanationSupported: true, wrongOptionActuallyWrong: true, learningTaskFits: true, safeChoices: true, reason: '근거가 있어요.' })) };
const answer = (value: unknown) => Response.json({ status: 'completed', output: [{ type: 'reasoning', summary: [] }, { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }] });

test('GPT is chosen when its key exists and Gemini stays available until then', () => {
  const from = (env: Record<string, string>) => quizProviderConfig(name => env[name]);
  assert.deepEqual(from({ OPENAI_API_KEY: 'o', GEMINI_API_KEY: 'g', GEMINI_QUIZ_MODEL: 'gemini-x' }), { provider: 'openai', apiKey: 'o', model: undefined });
  assert.deepEqual(from({ GEMINI_API_KEY: 'g' }), { provider: 'gemini', apiKey: 'g', model: undefined });
  assert.equal(from({ OPENAI_API_KEY: ' ', GEMINI_API_KEY: 'g' }).provider, 'gemini');
});

test('GPT requests use strict structured output, are not stored, and keep the separate review', async () => {
  let calls = 0;
  const service = createQuizService({ provider: 'openai', apiKey: 'secret', fetch: async (url, init) => {
    calls++;
    assert.equal(url, 'https://api.openai.com/v1/responses');
    assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer secret');
    const body = JSON.parse(init?.body as string);
    assert.equal(body.model, DEFAULT_OPENAI_QUIZ_MODEL);
    assert.equal(body.store, false);
    assert.equal(body.text.format.strict, true);
    assert.equal(/"(?:min|max)Length"/.test(JSON.stringify(body.text.format.schema)), false);
    assert.equal(JSON.stringify(body).includes('secret'), false);
    assert.equal(JSON.stringify(body.text.format.schema).includes('\\n'), false);
    if (calls === 1) assert.equal('evidenceQuote' in body.text.format.schema.properties.questions.items.properties, false);
    return answer(calls === 1 ? { questions: drafts.map(({ evidenceQuote: _quote, ...draft }) => draft) } : approved);
  } });
  const quiz = await service.getQuiz(lesson.id);
  assert.equal(quiz.model, DEFAULT_OPENAI_QUIZ_MODEL);
  assert.equal(calls, 2);
});

test('refused, cut-off, unauthorized and rate-limited GPT answers never become a quiz', async () => {
  const cases: [() => Response, string][] = [
    [() => Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] }), 'AI_INVALID_OUTPUT'],
    [() => Response.json({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] }), 'AI_INVALID_OUTPUT'],
    [() => new Response('{}', { status: 401 }), 'AI_NOT_CONFIGURED'],
    [() => new Response('{}', { status: 429 }), 'AI_BUSY'],
  ];
  for (const [respond, code] of cases) {
    const service = createQuizService({ provider: 'openai', apiKey: 'k', fetch: async () => respond() });
    await assert.rejects(service.getQuiz(lesson.id), (error: unknown) => error instanceof QuizServiceError && error.code === code);
  }
});

test('strict schema keeps array and enum limits while dropping only string lengths', () => {
  assert.deepEqual(openaiStrictSchema({ type: 'array', minItems: 0, items: { type: 'string', minLength: 8, maxLength: 9, enum: ['a'] } }),
    { type: 'array', minItems: 0, items: { type: 'string', enum: ['a'], description: '공백 포함 9자 이내' } });
});
