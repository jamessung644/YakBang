import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { lessons } from '../src/data/content';
import { cardText, parseGeneratedQuiz } from '../src/lib/quiz';
import { createQuizMiddleware } from '../server/quiz-api';
import { publicQuizChoices } from '../server/quiz-choice-catalog';
import { fitsQuestionFormat } from '../server/quiz-pedagogy';
import { createQuizService, DEFAULT_QUIZ_MODEL, QuizServiceError, reorderOptions, sourceDigest, verificationPassed } from '../server/quiz-service';

const lesson = lessons[0];
const drafts = () => lesson.cards.map((card, index) => ({
  prompt: index === 0 ? '심바스타틴을 먹는 분에게 자몽주스 주의 안내는 언제 해당할까요?' : '펙소페나딘 안내를 다시 읽고 있어요. 자몽은 이 약에 어떤 영향을 줄 수 있을까요?',
  explanation: card.body, misconception: index === 0 ? '심바스타틴을 복용하는 동안 자몽주스를 피하라는 안내예요.' : '같은 종류의 약도 성분에 따라 자몽의 영향이 다를 수 있어요.',
  evidenceCardIndex: index, evidenceQuote: cardText(lesson, index),
}));
const approved = () => ({ approved: true, questions: [0, 1].map(index => ({ index, grounded: true, unambiguous: true,
  answerCorrect: true, explanationSupported: true, wrongOptionActuallyWrong: true, learningTaskFits: true, safeChoices: true, reason: '카드 내용으로 확인됩니다.' })) });
const geminiResponse = (value: unknown) => Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(value) }] } }] });

test('grapefruit warning identifies the drug it applies to in the question itself', () => {
  const question = { ...drafts()[0], options: ['처방받은 약을 복용하는 기간', '하루 중 약을 삼키는 순간'], answerIndex: 0 };
  assert.equal(fitsQuestionFormat({ ...question, prompt: '자몽주스에 관한 주의 사항은 언제 해당하나요?' }, lesson), false);
  assert.equal(fitsQuestionFormat(question, lesson), true);
});

test('generates then separately verifies, deduplicates in flight and caches only verified output', async () => {
  let calls = 0;
  const provider: typeof fetch = async (url, init) => {
    calls++;
    assert.equal(String(url).includes('unit-test-key'), false);
    assert.equal(new Headers(init?.headers).get('x-goog-api-key'), 'unit-test-key');
    const body = JSON.parse(init?.body as string);
    assert.ok(body.generationConfig.responseJsonSchema);
    assert.ok(body.contents[0].parts[0].text.includes(lesson.cards[0].body));
    if (calls === 1) assert.deepEqual(body.generationConfig.responseJsonSchema.properties.questions.items.properties.evidenceQuote.enum, lesson.cards.map((_, index) => cardText(lesson, index)));
    return geminiResponse(calls === 1 ? { questions: drafts() } : approved());
  };
  const service = createQuizService({ apiKey: 'unit-test-key', fetch: provider, now: () => Date.UTC(2026, 10, 6) });
  const [first, simultaneous] = await Promise.all([service.getQuiz(lesson.id), service.getQuiz(lesson.id)]);
  assert.equal(calls, 2);
  assert.deepEqual(first, simultaneous);
  assert.equal(first.model, DEFAULT_QUIZ_MODEL);
  assert.equal(first.sourceDigest, sourceDigest(lesson));
  assert.ok(parseGeneratedQuiz(first, lesson));
  assert.deepEqual(first.questions.map(question => question.options[question.answerIndex]), publicQuizChoices.grapefruit.map(pair => pair[0]));
  first.questions[0].prompt = 'tampered';
  const cached = await service.getQuiz(lesson.id);
  assert.notEqual(cached.questions[0].prompt, 'tampered');
  assert.equal(calls, 2);
});

test('fabricated evidence is regenerated at most twice, never reviewed or returned when still invalid', async () => {
  let calls = 0;
  const questions = drafts();
  questions[0].evidenceQuote = `${lesson.cards[0].body} 바로잡기:`;
  const service = createQuizService({ apiKey: 'test', fetch: async (_url, init) => {
    calls++;
    assert.ok(JSON.parse(init?.body as string).generationConfig.responseJsonSchema.properties.questions.items.properties.prompt);
    return geminiResponse({ questions });
  } });
  await assert.rejects(service.getQuiz(lesson.id), (error: unknown) => error instanceof QuizServiceError && error.code === 'QUIZ_NOT_GROUNDED');
  await assert.rejects(service.getQuiz(lesson.id), (error: unknown) => error instanceof QuizServiceError && error.code === 'RETRY_LATER');
  assert.equal(calls, 3);
});

test('invalid structure or output gets one fresh generation followed by verification before caching', async () => {
  for (const firstResponse of [
    () => { const questions = drafts(); questions[0].evidenceQuote = '학습 자료에는 없는 인용문입니다.'; return geminiResponse({ questions }); },
    () => Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{invalid' }] } }] }),
  ]) {
    let calls = 0;
    const service = createQuizService({ apiKey: 'test', fetch: async (_url, init) => {
      calls++;
      if (calls === 1) return firstResponse();
      if (calls === 2) {
        assert.ok(JSON.parse(init?.body as string).contents[0].parts[0].text.includes('이전 결과가'));
        return geminiResponse({ questions: drafts() });
      }
      return geminiResponse(approved());
    } });
    const [result, concurrent] = await Promise.all([service.getQuiz(lesson.id), service.getQuiz(lesson.id)]);
    assert.ok(parseGeneratedQuiz(result, lesson));
    assert.deepEqual(result, concurrent);
    assert.equal((await service.getQuiz(lesson.id)).id, result.id);
    assert.equal(calls, 3);
  }
});

test('a failed review regenerates and verifies the fresh questions once before returning them', async () => {
  let calls = 0;
  const rejected = approved(); rejected.questions[0].answerCorrect = false;
  const service = createQuizService({ apiKey: 'test', fetch: async () => {
    calls++;
    return geminiResponse(calls % 2 === 1 ? { questions: drafts() } : calls === 2 ? rejected : approved());
  } });
  const result = await service.getQuiz(lesson.id);
  assert.ok(parseGeneratedQuiz(result, lesson));
  assert.equal((await service.getQuiz(lesson.id)).id, result.id);
  assert.equal(calls, 4);
});

test('three failed reviews are not returned or cached, then manual retry observes cooldown', async () => {
  let clock = Date.UTC(2026, 10, 6);
  let calls = 0;
  const rejected = approved();
  rejected.questions[0].answerCorrect = false;
  const service = createQuizService({ apiKey: 'test', now: () => clock, fetch: async () => {
    calls++;
    return geminiResponse(calls % 2 === 1 ? { questions: drafts() } : calls <= 6 ? rejected : approved());
  } });
  await assert.rejects(service.getQuiz(lesson.id), (error: unknown) => error instanceof QuizServiceError && error.code === 'QUIZ_REVIEW_FAILED');
  await assert.rejects(service.getQuiz(lesson.id), (error: unknown) => error instanceof QuizServiceError && error.code === 'RETRY_LATER');
  assert.equal(calls, 6);
  clock += 4_001;
  assert.ok(parseGeneratedQuiz(await service.getQuiz(lesson.id), lesson));
  assert.equal(calls, 8);
});

test('verification requires every check and both distinct question indexes', () => {
  assert.equal(verificationPassed(approved()), true);
  assert.equal(verificationPassed({ approved: true, questions: [] }), false);
  assert.equal(verificationPassed({ ...approved(), approved: false }), false);
  const duplicate = approved(); duplicate.questions[1].index = 0;
  assert.equal(verificationPassed(duplicate), false);
  const unsafe = approved(); unsafe.questions[1].explanationSupported = false;
  assert.equal(verificationPassed(unsafe), false);
  const trivial = approved(); trivial.questions[0].learningTaskFits = false;
  assert.equal(verificationPassed(trivial), false);
  const dangerous = approved(); dangerous.questions[1].safeChoices = false;
  assert.equal(verificationPassed(dangerous), false);
});

test('card order remains recall then application when the provider reverses its drafts', async () => {
  let calls = 0;
  const service = createQuizService({ apiKey: 'test', fetch: async () =>
    geminiResponse(++calls === 1 ? { questions: drafts().reverse() } : approved()) });
  const quiz = await service.getQuiz(lesson.id);
  assert.deepEqual(quiz.questions.map(question => question.evidenceCardIndex), [0, 1]);
  assert.equal(calls, 2);
});

test('partial quotes, generic prompts, yes/no answers and dangerous distractors are rejected before review', async () => {
  for (const edit of [
    { evidenceQuote: lesson.cards[0].body },
    { prompt: '다음 중 학습 카드에서 설명하는 내용은 무엇인가요?' },
    { options: ['맞아요', '아니에요'] },
    { options: ['약의 성분을 확인해요', '약을 두 배로 늘려요'] },
    { options: ['상표를 확인해요', '상표가 다르면 성분이 무조건 다르므로 겉면의 색상만 확인해요'] },
  ]) {
    const questions = drafts();
    Object.assign(questions[0], edit);
    let calls = 0;
    const service = createQuizService({ apiKey: 'test', fetch: async (_url, init) => {
      calls++;
      assert.ok(JSON.parse(init?.body as string).generationConfig.responseJsonSchema.properties.questions.items.properties.prompt);
      return geminiResponse({ questions });
    } });
    await assert.rejects(service.getQuiz(lesson.id), (e: unknown) => e instanceof QuizServiceError && e.code === 'QUIZ_NOT_GROUNDED');
    assert.equal(calls, 3);
  }
});

test('public medicine-list uses content choices even though its ID begins with medicine-', async () => {
  const source = lessons.find(item => item.id === 'medicine-list')!;
  const questions = source.cards.map((card, index) => ({
    prompt: index === 0 ? '약국에 가져갈 복용 목록에는 어디까지 적을까요?' : '약사에게 칼슘제와 약에 대해 물어요. 어떤 질문을 준비할까요?',
    explanation: card.body, misconception: index === 0 ? '비타민과 영양제도 함께 먹는 목록에 넣어요.' : '약사에게 두 제품을 함께 먹는 시간에 대해 물어요.',
    evidenceCardIndex: index, evidenceQuote: cardText(source, index),
  }));
  let calls = 0;
  const service = createQuizService({ apiKey: 'test', fetch: async () =>
    geminiResponse(++calls === 1 ? { questions } : approved()) });
  const quiz = await service.getQuiz(source.id);
  assert.ok(parseGeneratedQuiz(quiz, source));
  assert.equal(calls, 2);
});

test('same ingredient does not establish identical or interchangeable products in the basics lesson', async () => {
  const source = lessons.find(item => item.id === 'basics')!;
  for (const [field, claim] of [
    ['prompt', '두 제품이 같은 약인지 무엇을 보면 될까요?'],
    ['prompt', '상표가 다른 두 약 상자가 같거나 겹치는 약인지 보려면 포장에서 무엇을 찾아봐야 할까요?'],
    ['explanation', '상표가 달라도 동일한 약일 수 있어요.'],
    ['misconception', '성분과 함량이 같으면 대체할 수 있어요.'],
  ]) {
    const questions = source.cards.map((card, index) => ({
      prompt: index === 0 ? '다른 음식을 먹으면 약의 무엇이 달라질 수 있나요?' : '상표가 다른 두 약의 성분이 겹치는지 보려면 포장에서 무엇을 비교할까요?',
      explanation: card.body, misconception: card.body,
      evidenceCardIndex: index, evidenceQuote: cardText(source, index),
    }));
    Object.assign(questions[1], { [field]: claim });
    let calls = 0;
    const service = createQuizService({ apiKey: 'test', fetch: async () => { calls++; return geminiResponse({ questions }); } });
    await assert.rejects(service.getQuiz(source.id), (e: unknown) => e instanceof QuizServiceError && e.code === 'QUIZ_NOT_GROUNDED');
    assert.equal(calls, 3);
  }
});

test('questions retain the drug, the food or supplement, and the app search scope where these change the meaning', () => {
  const cases = [
    ['supplements', 0, '칼슘제나 철분제를 함께 먹을 때 줄어들 수 있는 것은 무엇일까요?', '레보티록신과 칼슘제를 함께 먹으면 무엇이 줄어들 수 있을까요?'],
    ['supplements', 0, '레보티록신을 먹을 때 줄어들 수 있는 것은 무엇일까요?', '철분제와 레보티록신을 함께 먹으면 무엇이 달라질 수 있을까요?'],
    ['vitamin-k', 1, '와파린 복용 중 식단을 크게 바꿀 때 의료진과 상의해야 하는 것은 무엇인가요?', '와파린을 먹는 중에 시금치를 먹는 습관을 바꾸고 싶어요. 어떤 점을 의료진에게 말할까요?'],
    ['vitamin-k', 1, '녹색 잎채소를 먹는 습관을 바꾸고 싶어요. 어떤 점을 의료진에게 말할까요?', '와파린을 먹고 있어요. 비타민 K가 많은 음식을 먹는 습관을 크게 바꾸려면 무엇을 상의할까요?'],
    ['read-evidence', 1, '두 약을 앱에서 검색했는데 결과가 안 나왔다면 화면으로 무엇을 알 수 있나요?', '내 약과 음식을 앱에서 검색했는데 결과가 없어요. 이 화면으로 무엇을 알 수 있을까요?'],
  ] as const;
  for (const [id, index, bad, good] of cases) {
    const source = lessons.find(item => item.id === id)!;
    const question = { ...drafts()[index], options: [...publicQuizChoices[id][index]], answerIndex: 0, evidenceQuote: cardText(source, index) };
    assert.equal(fitsQuestionFormat({ ...question, prompt: bad }, source), false, bad);
    assert.equal(fitsQuestionFormat({ ...question, prompt: good }, source), true, good);
  }
});

test('missing credentials, unknown lessons, upstream errors and incomplete output never become static questions', async () => {
  let calls = 0;
  const forbidden: typeof fetch = async () => { calls++; throw new Error('should not call'); };
  await assert.rejects(createQuizService({ fetch: forbidden }).getQuiz(lesson.id), (e: unknown) => e instanceof QuizServiceError && e.code === 'AI_NOT_CONFIGURED');
  await assert.rejects(createQuizService({ apiKey: 'test', fetch: forbidden }).getQuiz('nonexistent'), (e: unknown) => e instanceof QuizServiceError && e.status === 404);
  assert.equal(calls, 0);
  const unavailable = createQuizService({ apiKey: 'test', fetch: async () => new Response('private provider detail', { status: 500 }) });
  await assert.rejects(unavailable.getQuiz(lesson.id), (e: unknown) => e instanceof QuizServiceError && e.code === 'AI_UNAVAILABLE' && !e.message.includes('private'));
  const interrupted = createQuizService({ apiKey: 'test', fetch: async () => Response.json({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: JSON.stringify({ questions: drafts() }) }] } }] }) });
  await assert.rejects(interrupted.getQuiz(lesson.id), (e: unknown) => e instanceof QuizServiceError && e.code === 'AI_INVALID_OUTPUT');
  const timedOut = createQuizService({ apiKey: 'test', fetch: async () => { throw new DOMException('private network detail', 'TimeoutError'); } });
  await assert.rejects(timedOut.getQuiz(lesson.id), (e: unknown) => e instanceof QuizServiceError && e.code === 'AI_UNAVAILABLE' && !e.message.includes('private'));
});

test('source digest changes with card facts or source metadata', () => {
  const changedCard = structuredClone(lesson); changedCard.cards[0].body += ' 내용이 바뀌었어요.';
  const changedSource = structuredClone(lesson); changedSource.sources[0].url += '#updated';
  assert.match(sourceDigest(lesson), /^[a-f0-9]{64}$/);
  assert.notEqual(sourceDigest(lesson), sourceDigest(changedCard));
  assert.notEqual(sourceDigest(lesson), sourceDigest(changedSource));
});

test('all full-card quote choices fit the grounded quote length limits', () => {
  for (const sourceLesson of lessons) {
    for (const [index] of sourceLesson.cards.entries()) {
      const quote = cardText(sourceLesson, index);
      assert.ok(quote.length >= 8 && quote.length <= 240, `${sourceLesson.id} card ${index}`);
      assert.ok(quote.includes(sourceLesson.cards[index].takeaway));
    }
  }
});

test('random option ordering preserves the actual correct answer and leaves the source untouched', () => {
  for (const answerIndex of [0, 1]) {
    const original = { ...drafts()[0], options: [...publicQuizChoices.grapefruit[0]], answerIndex };
    for (const reverse of [false, true]) {
      const result = reorderOptions(original, reverse);
      assert.equal(result.options[result.answerIndex], original.options[answerIndex]);
      assert.notEqual(result.options, original.options);
      assert.equal(result.evidenceQuote, original.evidenceQuote);
    }
  }
});

test('provider configuration failures cannot invite endless learner retries', async () => {
  for (const status of [400, 401, 403, 404]) {
    let calls = 0;
    const service = createQuizService({ apiKey: 'test', fetch: async () => { calls++; return new Response('private detail', { status }); } });
    await assert.rejects(service.getQuiz(lesson.id), (e: unknown) => e instanceof QuizServiceError && e.retryable === false && !e.message.includes('private'));
    assert.equal(calls, 1);
  }
});

test('provider rate limits and network failures are not automatically retried even after a rejected generation', async () => {
  for (const fail of [
    () => new Response('private detail', { status: 429 }),
    () => new Response('private detail', { status: 500 }),
    () => { throw new DOMException('private detail', 'TimeoutError'); },
  ]) {
    for (const rejectFirst of [false, true]) {
      let calls = 0;
      const service = createQuizService({ apiKey: 'test', fetch: async () => {
        calls++;
        if (rejectFirst && calls === 1) return geminiResponse({ questions: [] });
        return fail();
      } });
      await assert.rejects(service.getQuiz(lesson.id), (e: unknown) => e instanceof QuizServiceError && ['AI_BUSY', 'AI_UNAVAILABLE'].includes(e.code));
      assert.equal(calls, rejectFirst ? 2 : 1);
    }
  }
});

test('HTTP boundary rejects arbitrary facts, wrong methods, cross origins, oversized and malformed requests', async () => {
  let requests = 0;
  const middleware = createQuizMiddleware({ getQuiz: async () => { requests++; throw new QuizServiceError('AI_NOT_CONFIGURED', 'AI 연결 설정을 확인해야 해요.', 503, false); } });
  const server = createServer((req, res) => { void middleware(req, res, () => { res.writeHead(404); res.end(); }); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  const post = (body: string, headers: Record<string, string> = {}) => fetch(`${base}/api/quiz`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body });
  try {
    const get = await fetch(`${base}/api/quiz`);
    assert.equal(get.status, 405);
    assert.equal(get.headers.get('allow'), 'POST');
    assert.equal((await post(JSON.stringify({ lessonId: lesson.id, source: 'untrusted medical data' }))).status, 400);
    assert.equal((await post('{broken')).status, 400);
    assert.equal((await post(JSON.stringify({ lessonId: lesson.id }), { Origin: 'https://unrelated.example' })).status, 403);
    assert.equal((await post(JSON.stringify({ lessonId: 'x'.repeat(2_000) }))).status, 413);
    assert.equal((await post(JSON.stringify({ lessonId: lesson.id }), { 'Content-Type': 'text/plain' })).status, 415);
    assert.equal(requests, 0);
    const result = await post(JSON.stringify({ lessonId: lesson.id }), { Origin: base });
    assert.equal(result.status, 503);
    assert.equal((await result.json()).code, 'AI_NOT_CONFIGURED');
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal(requests, 1);
    assert.equal((await fetch(`${base}/other`)).status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('a question that passed is kept while only the rejected one is rewritten with the reviewer reason', async () => {
  const bodies: string[] = [];
  const service = createQuizService({ apiKey: 'test', fetch: async (_url, init) => {
    bodies.push(init?.body as string);
    if (bodies.length === 1) return geminiResponse({ questions: drafts() });
    if (bodies.length === 2) { const review = approved(); review.approved = false; review.questions[1].learningTaskFits = false; review.questions[1].reason = '범위를 좁혀야 합니다.'; return geminiResponse(review); }
    if (bodies.length === 3) { const questions = drafts(); questions[0].explanation = '바뀌면 안 되는 첫 문항의 새 해설이에요.'; questions[1].explanation = '펙소페나딘은 흡수량이 줄 수 있어요.'; return geminiResponse({ questions }); }
    return geminiResponse(approved());
  } });
  const quiz = await service.getQuiz(lesson.id);
  assert.equal(bodies.length, 4);
  assert.ok(bodies[2].includes('범위를 좁혀야 합니다.'));
  assert.equal(quiz.questions[0].explanation, drafts()[0].explanation);
  assert.equal(quiz.questions[1].explanation, '펙소페나딘은 흡수량이 줄 수 있어요.');
  assert.ok(bodies[3].includes('펙소페나딘은 흡수량이 줄 수 있어요.'));
});

test('an unapproved review that names no failure trusts neither question', async () => {
  let calls = 0;
  const service = createQuizService({ apiKey: 'test', fetch: async () => geminiResponse(++calls % 2 ? { questions: drafts() } : { ...approved(), approved: false }) });
  await assert.rejects(service.getQuiz(lesson.id), (error: unknown) => error instanceof QuizServiceError && error.code === 'QUIZ_REVIEW_FAILED');
});
