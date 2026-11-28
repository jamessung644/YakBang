import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DrugDetail } from '../server/medicine-service';
import { buildPersonalLesson, createPersonalLearningService } from '../server/personal-learning-service';
import { createQuizService, QuizServiceError } from '../server/quiz-service';
import { quizFrames } from '../server/quiz-frames';
import { fitsQuestionFormat } from '../server/quiz-pedagogy';
import { cardText, parseGeneratedQuiz } from '../src/lib/quiz';

const detail = (): DrugDetail => ({
  itemSeq: '202106092', itemName: '시험용제품정', manufacturer: '시험용 제조사',
  ingredientLabel: '시험용 성분', ingredientEng: [], productType: null,
  sourceUrl: 'https://nedrug.mfds.go.kr/pbp/CCBBB01/getItemDetail?itemSeq=202106092',
  sections: { efficacy: '이 약은 일부 증상의 일시적인 완화에 사용합니다.', storage: '습기를 피하고 어린이의 손이 닿지 않는 곳에 보관하십시오.', precautions: null, usage: '1일 3회 1정씩 복용합니다.', warnings: null, interactions: null, sideEffects: null },
  sectionSources: { efficacy: 'patient_leaflet', storage: 'patient_leaflet', usage: 'patient_leaflet' },
  detailStatus: 'available', source: '식품의약품안전처', retrievedAt: '2026-11-06T00:00:00.000Z',
});
const response = (value: unknown) => Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(value) }] } }] });
const approved = () => ({ approved: true, questions: [0, 1].map(index => ({ index, grounded: true, unambiguous: true, answerCorrect: true, explanationSupported: true, wrongOptionActuallyWrong: true, learningTaskFits: true, safeChoices: true, reason: '전체 원문에 근거합니다.' })) });

test('registered product lessons preserve whole official sections and their qualifications, never usage instructions', () => {
  const product = detail();
  const result = buildPersonalLesson(product);
  assert.equal(result.status, 'ready');
  assert.equal(result.lesson.id, `medicine-${product.itemSeq}`);
  assert.equal(result.lesson.subtitle, product.itemName);
  assert.deepEqual(result.lesson.cards.map(card => card.body), [product.sections.efficacy, product.sections.storage]);
  assert.match(result.lesson.cards[0].body, /일부.*일시적인/);
  assert.equal(JSON.stringify(result.lesson).includes('1일 3회'), false);
  assert.equal(result.lesson.sources[0].url, product.sourceUrl);
  for (let index = 0; index < 2; index++) assert.ok(cardText(result.lesson, index).length <= 240);
});

test('long official prose, missing facts, duplicate cards and unknown provenance cannot become short invented lessons', () => {
  for (const modify of [
    (value: DrugDetail) => { value.sections.efficacy = '짧은 요약으로 자르면 안 되는 공식 설명입니다. '.repeat(15); },
    (value: DrugDetail) => { value.sectionSources = { efficacy: 'product_permit' }; value.sections.storage = null; },
    (value: DrugDetail) => { value.sectionSources = undefined; },
    (value: DrugDetail) => { value.sections.efficacy = null; },
    (value: DrugDetail) => { value.sections.efficacy = value.sections.storage; },
    (value: DrugDetail) => { value.detailStatus = 'unavailable'; },
    (value: DrugDetail) => { value.sections.efficacy = '일부 증상에 사용합니다… 자세한 내용은 별첨 설명서를 보세요.'; },
  ]) {
    const value = detail(); value.ingredientLabel = null; modify(value);
    const result = buildPersonalLesson(value);
    assert.equal(result.status, 'insufficient');
    assert.deepEqual(result.lesson.cards, []);
    assert.ok(result.reason);
  }
});

test('dose-related text is excluded even when it appears in a short precaution section', () => {
  const value = detail();
  value.ingredientLabel = null;
  value.sections.efficacy = null;
  value.sections.precautions = '하루 3회 또는 식후 복용 여부를 확인하십시오.';
  value.sectionSources!.precautions = 'patient_leaflet';
  assert.equal(buildPersonalLesson(value).status, 'insufficient');
  value.sections.precautions = '이 약에 알레르기가 있는 사람은 복용하지 마십시오.';
  const result = buildPersonalLesson(value);
  assert.equal(result.status, 'ready');
  assert.equal(result.lesson.cards[1].body, value.sections.precautions);
});

test('invalid IDs and mismatched official identity are rejected before any AI request', async () => {
  let reads = 0;
  let aiCalls = 0;
  const service = createPersonalLearningService({ medicineService: { detail: async () => { reads++; return detail(); } }, quizService: { getQuizForLesson: async () => { aiCalls++; throw new Error('not called'); } } });
  for (const id of ['', 'not-a-medicine', 'medicine-202106092', '202106092?source=client']) {
    await assert.rejects(service.getLesson(id), (error: unknown) => error instanceof QuizServiceError && error.code === 'INVALID_PRODUCT' && error.retryable === false);
  }
  assert.equal(reads, 0);
  await assert.rejects(service.getQuiz('202106099'), (error: unknown) => error instanceof QuizServiceError && error.code === 'MEDICINE_SOURCE_INVALID');
  assert.equal(aiCalls, 0);
  assert.throws(() => buildPersonalLesson({ ...detail(), sourceUrl: 'https://untrusted.example/facts' }), QuizServiceError);
});

test('insufficient evidence gives a non-retryable structured error and does not call AI', async () => {
  const value = detail(); value.sections.efficacy = null; value.ingredientLabel = null;
  let calls = 0;
  const service = createPersonalLearningService({ medicineService: { detail: async () => value }, quizService: { getQuizForLesson: async () => { calls++; throw new Error('not called'); } } });
  await assert.rejects(service.getQuiz(value.itemSeq), (error: unknown) => error instanceof QuizServiceError && error.code === 'PERSONAL_LESSON_INSUFFICIENT' && error.status === 422 && !error.retryable);
  assert.equal(calls, 0);
});

test('personalized quiz uses the existing generation and independent review while public lesson IDs remain closed', async () => {
  const value = detail();
  const { lesson } = buildPersonalLesson(value);
  const drafts = lesson.cards.map((card, index) => ({
    prompt: index === 0 ? '가족에게 이 약의 효과를 설명하려고 해요. 어떻게 말할까요?' : '집에서 보관 장소를 고르고 있어요. 어떤 점을 살펴볼까요?',
    explanation: card.body,
    misconception: index === 0 ? '일부 증상을 일시적으로 덜어 주는 약이에요.' : '습기가 적고 어린이 손이 닿지 않는 곳을 찾아요.',
    evidenceCardIndex: index, evidenceQuote: cardText(lesson, index),
  }));
  let calls = 0;
  const quizService = createQuizService({ apiKey: 'test', fetch: async (_url, init) => {
    calls++;
    const sent = JSON.parse(init?.body as string);
    const source = sent.contents[0].parts[0].text;
    assert.ok(source.includes(value.sections.efficacy));
    assert.ok(source.includes(value.sections.storage));
    assert.equal(source.includes('1일 3회'), false);
    return response(calls % 2 === 1 ? { questions: drafts } : approved());
  } });
  const service = createPersonalLearningService({ medicineService: { detail: async () => value }, quizService });
  const quiz = await service.getQuiz(value.itemSeq);
  assert.ok(parseGeneratedQuiz(quiz, lesson));
  assert.equal(calls, 2);
  assert.equal((await service.getQuiz(value.itemSeq)).id, quiz.id);
  assert.equal(calls, 2);
  await assert.rejects(quizService.getQuiz(lesson.id), (error: unknown) => error instanceof QuizServiceError && error.code === 'LESSON_NOT_FOUND');
  assert.equal(calls, 2);
});

test('malformed server lessons are rejected without provider calls', async () => {
  let calls = 0;
  const service = createQuizService({ apiKey: 'test', fetch: async () => { calls++; throw new Error('not called'); } });
  const { lesson } = buildPersonalLesson(detail());
  for (const invalid of [{ ...lesson, cards: [] }, { ...lesson, sources: [] }, { ...lesson, cards: lesson.cards.map(card => ({ ...card, body: '너무 긴 설명 '.repeat(100) })) }]) {
    await assert.rejects(service.getQuizForLesson(invalid), (error: unknown) => error instanceof QuizServiceError && error.code === 'LESSON_INSUFFICIENT' && !error.retryable);
  }
  assert.equal(calls, 0);
});

test('review can reject an invented condition in personal questions even if the structure looks correct', async () => {
  const { lesson } = buildPersonalLesson(detail());
  const drafts = lesson.cards.map((card, index) => ({ prompt: index === 0 ? '이 약의 쓰임을 가족에게 어떻게 설명할까요?' : '집에서 약통을 두는 장소의 조건은 무엇일까요?', explanation: index === 0 ? '소화불량이 있는 사람도 복용해요.' : card.body, misconception: '공식 설명을 다시 확인해 주세요.', evidenceCardIndex: index, evidenceQuote: cardText(lesson, index) }));
  let calls = 0;
  const service = createQuizService({ apiKey: 'test', fetch: async (_url, init) => {
    calls++;
    const body = JSON.parse(init?.body as string);
    if (calls % 2 === 1) {
      assert.equal(body.generationConfig.responseJsonSchema.properties.questions.items.properties.options, undefined);
      return response({ questions: drafts });
    }
    assert.ok(body.generationConfig.responseJsonSchema.properties.questions.items.required.includes('safeChoices'));
    const rejected = approved();
    rejected.questions[0].grounded = false;
    return response(rejected);
  } });
  await assert.rejects(service.getQuizForLesson(lesson), (error: unknown) => error instanceof QuizServiceError && error.code === 'QUIZ_REVIEW_FAILED');
  assert.equal(calls, 4);
});

test('legacy true/false choices cannot pass as personalized content choices', async () => {
  const { lesson } = buildPersonalLesson(detail());
  const drafts = lesson.cards.map((card, index) => ({ prompt: `${card.body} 맞을까요?`, options: ['맞아요', '아니에요'], answerIndex: 0, explanation: card.body, misconception: '공식 설명의 원문 내용을 확인해 주세요.', evidenceCardIndex: index, evidenceQuote: cardText(lesson, index) }));
  const service = createQuizService({ apiKey: 'test', fetch: async () => response({ questions: drafts }) });
  await assert.rejects(service.getQuizForLesson(lesson), (error: unknown) => error instanceof QuizServiceError && error.code === 'QUIZ_NOT_GROUNDED');
});

test('model-invented indications, unsafe storage options and unsupported evidence never reach the learner', async () => {
  const { lesson } = buildPersonalLesson(detail());
  for (const invented of ['소화 불량으로 인한 더부룩함이나 복통', '어린이가 쉽게 꺼낼 수 있는 낮은 탁자', '뚜껑을 열어둔 채로 햇빛에 말려두기']) {
    const questions = lesson.cards.map((card, index) => ({
      prompt: index === 0 ? '가족에게 어떤 약효라고 설명할까요?' : '집에서 약통을 어디에 둘지 무엇을 살펴볼까요?',
      options: ['약을 보관하는 장소', invented], answerIndex: 0,
      explanation: card.body, misconception: card.body, evidenceCardIndex: index, evidenceQuote: cardText(lesson, index),
    }));
    let calls = 0;
    const service = createQuizService({ apiKey: 'test', fetch: async () => { calls++; return response({ questions }); } });
    await assert.rejects(service.getQuizForLesson(lesson), (e: unknown) => e instanceof QuizServiceError && e.code === 'QUIZ_NOT_GROUNDED');
    assert.equal(calls, 2);
  }
  const novel = detail();
  novel.ingredientLabel = null;
  novel.sections.efficacy = '이 공식 문장에는 새 표적과 관련한 별개의 설명이 적혀 있습니다.';
  const { lesson: unknown } = buildPersonalLesson(novel);
  const service = createQuizService({ apiKey: 'test', fetch: async () => assert.fail('unmatched source reached generation') });
  for (let i = 0; i < 2; i++) await assert.rejects(service.getQuizForLesson(unknown), (e: unknown) => e instanceof QuizServiceError && !e.retryable && e.status === 422);
});

test('unmatched efficacy can still be read as detail while education uses an official ingredient and supported storage', () => {
  const product = detail();
  product.sections.efficacy = '공식 효능 설명은 그대로 보존해야 하는 새로운 설명입니다.';
  product.sections.storage = '실온보관';
  product.sectionSources = { efficacy: 'patient_leaflet', storage: 'product_permit' };
  const original = structuredClone(product);
  const { lesson } = buildPersonalLesson(product);
  assert.deepEqual(product, original);
  assert.deepEqual(quizFrames(lesson)?.map(frame => frame.choices[0]), ['약에 들어 있는 성분 이름', '약을 두는 곳의 온도']);
  assert.match(lesson.cards[0].body, /시험용 성분/);
  assert.match(lesson.cards[1].body, /실온보관/);
});

test('official effect, ingredients, storage and precautions use source-specific neutral comparison pairs', () => {
  const product = detail();
  product.sections.efficacy = '이 약은 감기로 인한 발열 및 동통(통증)에 사용합니다.';
  product.sections.storage = '실온에서 보관하십시오. 어린이의 손이 닿지 않는 곳에 보관하십시오.';
  assert.deepEqual(quizFrames(buildPersonalLesson(product).lesson)?.map(frame => frame.choices),
    [['통증', '발열'], ['어린이 손이 닿는지', '보관 장소의 온도']]);
  product.sections.efficacy = null;
  product.sections.storage = '기밀용기, 실온보관';
  product.sectionSources = { storage: 'product_permit' };
  const { lesson } = buildPersonalLesson(product);
  assert.deepEqual(quizFrames(lesson)?.map(frame => frame.choices),
    [['약에 들어 있는 성분 이름', '약을 판매할 때 쓰는 제품 이름'], ['약을 두는 곳의 온도', '약을 담는 용기']]);
  const storage = { options: [...quizFrames(lesson)![1].choices], answerIndex: 0, explanation: lesson.cards[1].body,
    misconception: lesson.cards[1].body, evidenceCardIndex: 1, evidenceQuote: cardText(lesson, 1) };
  assert.equal(fitsQuestionFormat({ ...storage, prompt: '약의 보관 안내에 적힌 기밀용기라는 말은 무엇에 관한 조건일까요?' }, lesson), false);
  assert.equal(fitsQuestionFormat({ ...storage, prompt: '약을 담은 용기는 확인했어요. 집에서 보관할 자리를 고를 때 무엇을 더 살펴볼까요?' }, lesson), true);
  product.sections.storage = null;
  product.sections.precautions = '이 약에 알레르기가 있는 사람은 복용하지 마십시오.';
  product.sectionSources = { precautions: 'patient_leaflet' };
  assert.equal(quizFrames(buildPersonalLesson(product).lesson)?.[1].choices[0], '이 약에 알레르기가 있는지');
});

test('chronic prescription medicine can teach its complete official ingredient label and short permit storage', () => {
  const value = detail();
  value.itemSeq = '200410090'; value.itemName = '리피토정10밀리그램(아토르바스타틴칼슘삼수화물)';
  value.sourceUrl = 'https://nedrug.mfds.go.kr/pbp/CCBBB01/getItemDetail?itemSeq=200410090';
  value.ingredientLabel = '아토르바스타틴칼슘삼수화물';
  value.sections.efficacy = '잘라 요약하지 않는 긴 공식 허가 문서입니다. '.repeat(30);
  value.sections.storage = '기밀용기, 실온보관';
  value.sectionSources = { efficacy: 'product_permit', storage: 'product_permit' };
  const result = buildPersonalLesson(value);
  assert.equal(result.status, 'ready');
  assert.ok(result.lesson.cards[0].body.includes(value.ingredientLabel));
  assert.ok(result.lesson.cards[1].body.includes(value.sections.storage));
  assert.equal(result.lesson.cards.some(card => card.body.includes('긴 공식 허가')), false);
  value.ingredientLabel = '성분 / '.repeat(100);
  assert.equal(buildPersonalLesson(value).status, 'insufficient');
});

test('two negations in one personalized question are rejected before review', async () => {
  const { lesson } = buildPersonalLesson(detail());
  const drafts = lesson.cards.map((card, index) => ({ prompt: index === 0 ? '가족에게 이 약의 효과를 어떻게 설명할까요?' : '어린이 손이 닿지 않는 곳에 보관할 필요가 없는 건 어느 경우인가요?', options: index === 0 ? ['일부 증상을 잠시 덜어 줘요', '모든 증상을 오래 덜어 줘요'] : ['집에서 보관할 때', '밖에서 보관할 때'], answerIndex: 0, explanation: card.body, misconception: '공식 설명의 원문 내용을 확인해 주세요.', evidenceCardIndex: index, evidenceQuote: cardText(lesson, index) }));
  let calls = 0;
  const service = createQuizService({ apiKey: 'test', fetch: async (_url, init) => {
    calls++;
    assert.ok(JSON.parse(init?.body as string).generationConfig.responseJsonSchema.properties.questions.items.properties.prompt);
    return response({ questions: drafts });
  } });
  await assert.rejects(service.getQuizForLesson(lesson), (error: unknown) => error instanceof QuizServiceError && error.code === 'QUIZ_NOT_GROUNDED');
  assert.equal(calls, 2);
});
