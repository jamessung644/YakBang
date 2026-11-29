import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DrugDetail } from '../server/medicine-service';
import { buildPersonalLesson, createPersonalLearningService, dailyRotation } from '../server/personal-learning-service';
import { createQuizService, QuizServiceError } from '../server/quiz-service';
import { quizFrames } from '../server/quiz-frames';
import { personalTopics, topicFrame } from '../server/personal-topics';
import { fitsQuestionFormat } from '../server/quiz-pedagogy';
import { cardText, parseGeneratedQuiz } from '../src/lib/quiz';

const detail = (): DrugDetail => ({
  itemSeq: '202106092', itemName: '시험용제품정', manufacturer: '시험용 제조사',
  ingredientLabel: '시험용 성분', ingredientEng: [], productType: null,
  sourceUrl: 'https://nedrug.mfds.go.kr/pbp/CCBBB01/getItemDetail?itemSeq=202106092',
  sections: { efficacy: '이 약은 일부 증상의 일시적인 완화에 사용합니다.', storage: '습기를 피해 실온에서 보관하십시오.', precautions: null, usage: '1일 3회 1정씩 복용합니다.', warnings: null, interactions: null, sideEffects: null },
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
    prompt: index === 0 ? '가족에게 이 약의 효과를 설명하려고 해요. 어떻게 말할까요?' : '집에서 약을 둘 곳을 정해요. 설명서가 보관하라고 한 곳은 어디일까요?',
    explanation: card.body,
    misconception: index === 0 ? '일부 증상을 일시적으로 덜어 주는 약이에요.' : '설명서는 습기를 피하는 곳을 안내해요.',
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
  assert.equal(calls, 6);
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
    assert.equal(calls, 3);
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
  assert.deepEqual(quizFrames(lesson)?.map(frame => frame.choices[0]), ['약에 들어 있는 성분 이름', '실온']);
  assert.match(lesson.cards[0].body, /시험용 성분/);
  assert.match(lesson.cards[1].body, /실온보관/);
});

test('official effect, ingredients, storage and precautions use source-specific neutral comparison pairs', () => {
  const product = detail();
  product.sections.efficacy = '이 약은 감기로 인한 발열 및 동통(통증)에 사용합니다.';
  product.sections.storage = '실온에서 보관하십시오. 어린이의 손이 닿지 않는 곳에 보관하십시오.';
  assert.deepEqual(quizFrames(buildPersonalLesson(product).lesson)?.map(frame => frame.choices),
    [['통증', '발열'], ['실온', '냉장고 안']]);
  product.sections.efficacy = null;
  product.sections.storage = '기밀용기, 실온보관';
  product.sectionSources = { storage: 'product_permit' };
  const { lesson } = buildPersonalLesson(product);
  assert.deepEqual(quizFrames(lesson)?.map(frame => frame.choices),
    [['약에 들어 있는 성분 이름', '약을 판매할 때 쓰는 제품 이름'], ['실온', '냉장고 안']]);
  product.sections.storage = '2~8℃ 냉장보관'; // never offered against room temperature
  assert.notEqual(quizFrames(buildPersonalLesson(product).lesson)?.[1]?.choices[0], '실온');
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
  assert.equal(calls, 3);
});

const leaflet = (): DrugDetail => ({ ...detail(), sections: {
  efficacy: '이 약은 두통, 근육통에 사용합니다.', usage: '1일 3회 1정씩 복용합니다.',
  warnings: null,
  precautions: '이 약에 과민증 환자, 12세 미만의 소아는 이 약을 복용하지 마십시오.\n\n이 약을 복용하기 전에 심한 고혈압, 고령자(노인), 임부 또는 수유부, 고령자는 의사 또는 약사와 상의하십시오.\n\n복용 중에 음주하지 마십시오.\n\n이 약 복용 후 졸음이 나타날 수 있으므로 운전 및 기계조작 시 주의하십시오.',
  interactions: '과량의 알코올, 진정제와 함께 복용하지 마십시오.\n\n저용량 아스피린, 와파린을 복용하는 환자는 의사 또는 약사와 상의하십시오.',
  sideEffects: '근육통, 구역, 발진 등이 나타나는 경우 복용을 즉각 중지하고 의사 또는 약사와 상의하십시오.',
  storage: '실온에서 보관하십시오. 어린이의 손이 닿지 않는 곳에 보관하십시오.',
}, sectionSources: Object.fromEntries(['efficacy', 'usage', 'precautions', 'interactions', 'sideEffects', 'storage'].map(key => [key, 'patient_leaflet'])) });

test('a full leaflet teaches facts of this medicine; general advice, storage and ingredient names are only fallbacks', () => {
  assert.deepEqual(personalTopics(leaflet()).map(topic => topic.kind), ['use', 'sideEffect', 'interaction', 'food', 'activity']);
  const seen = new Set([0, 1, 2, 3, 4].flatMap(rotation => buildPersonalLesson(leaflet(), rotation).lesson.cards.map(card => card.title)));
  assert.equal(seen.size, 5);
  for (let rotation = 0; rotation < 5; rotation++) {
    const { lesson } = buildPersonalLesson(leaflet(), rotation);
    assert.equal(lesson.cards.some(card => /보관|성분 이름/.test(card.title)), false);
    assert.equal(JSON.stringify(lesson).includes('1일 3회'), false);
    for (const [index, frame] of quizFrames(lesson)!.entries()) {
      assert.ok(cardText(lesson, index).length <= 240);
      for (const choice of frame.choices) assert.ok(choice.length >= 2 && choice.length <= 30);
    }
  }
  const little = leaflet(); little.sections.efficacy = '새로운 증상에 사용합니다.'; little.sections.interactions = null;
  little.sections.precautions = '이 약을 복용하기 전에 고령자는 의사 또는 약사와 상의하십시오.';
  assert.deepEqual(personalTopics(little).map(topic => topic.kind), ['people']);
});

test('asking a pharmacist is never the wrong answer and no option models a risky action as right', () => {
  const only = leaflet(); only.sections.interactions = '진정제와 함께 복용하지 마십시오.';
  assert.equal(personalTopics(only).some(topic => topic.kind === 'interaction'), false);
  for (const value of [leaflet(), { ...leaflet(), sections: { ...leaflet().sections, interactions: '와파린을 복용하는 환자는 의사 또는 약사와 상의하십시오.' } }]) {
    for (const topic of personalTopics(value)) assert.equal(/상의|빼기|중단|끊/.test(topicFrame(topic.card)!.choices[1]), false);
  }
});

test('qualified, ambiguous or unexplained items are never turned into a question', () => {
  const bodies = personalTopics(leaflet()).map(topic => topic.card.body).join('\n');
  assert.ok(bodies.includes('“진정제(긴장을 가라앉히는 약)”는 이 약과 함께 먹지 말라고'));
  assert.ok(bodies.includes('“와파린(피가 굳는 것을 막는 약)”을 먹고 있다면 의사나 약사와 상의하라고'));
  assert.equal(/알코올|아스피린|임부|수유부|소아/.test(bodies), false);
  const gout = leaflet(); gout.sections.efficacy = '이 약은 급성통풍에 사용합니다.';
  assert.equal(personalTopics(gout).some(topic => topic.kind === 'use'), false);
  const background = leaflet(); background.sections.efficacy = '이 약은 고위험군(고혈압, 당뇨병 환자)의 혈전 생성 억제에 사용합니다.';
  const use = topicFrame(personalTopics(background)[0].card)!;
  assert.equal(use.choices[0], '피가 굳어 생긴 덩어리');
  assert.equal(/혈압|혈당/.test(use.choices[1]), false);
  const constitution = leaflet(); constitution.sections.efficacy = '묽은 변 또는 설사 경향이 있는 사람의 다음 증상 : 소화불량, 트림';
  assert.equal(topicFrame(personalTopics(constitution)[0].card)!.choices[0], '소화가 안 되는 것');
  const overlap = leaflet(); overlap.sections.sideEffects = '두통, 구역, 발진 등이 나타나는 경우 복용을 즉각 중지하고 의사 또는 약사와 상의하십시오.';
  assert.equal(personalTopics(overlap).some(topic => topic.kind === 'sideEffect'), false);
  const sun = leaflet(); sun.sections.sideEffects += ' 햇빛을 피하십시오.';
  assert.equal(personalTopics(sun).some(topic => topic.kind === 'activity'), false);
});

test('a disease that only describes the patient or qualifies a symptom is never taught as the use', () => {
  const use = (efficacy: string) => {
    const value = leaflet(); value.sections.efficacy = efficacy;
    const topic = personalTopics(value).find(item => item.kind === 'use');
    return topic ? topicFrame(topic.card)!.choices[0] : null;
  };
  assert.equal(use('1. 본태성 고혈압 2. 고혈압의 치료요법으로서, 고혈압을 동반한 제2형 당뇨병성 만성 신장질환 환자의 단백뇨 감소'), '높은 혈압');
  assert.equal(use('제2형 당뇨병 환자의 (1) 심근경색증 위험성 감소 (2) 협심증에 대한 위험성 감소 2. 원발성 고콜레스테롤혈증'), '높은 콜레스테롤');
  assert.equal(use('불안정형 협심증에서 혈전 생성 억제'), '피가 굳어 생긴 덩어리');
  assert.equal(use('간기능 개선과 염증성 소장 질환의 소화불량에 사용합니다.'), null);
  assert.equal(use('이 약은 감기로 인한 발열에 사용합니다.'), null);
  assert.equal(use('제2형 당뇨병 환자의 혈당조절을 향상시키기 위해'), '높은 혈당');
  assert.equal(use('천식환자의 치료'), '천식');
  assert.equal(use('고혈압 환자의 부종'), null);
});

test('permit prose never teaches a drug interaction location, and keeps whole food sentences', () => {
  const value = leaflet();
  value.sections = { ...value.sections, efficacy: '본태고혈압', interactions: null, sideEffects: null,
    precautions: '1. 다음 환자에는 투여하지 말 것.\n1) 수유부\n2. 다음 환자에는 신중히 투여할 것.\n1) 고령자\n3. 이상반응\n1) 정신신경계 : 두통, 졸음\n4. 상호작용\n1) 와파린의 약동학에 영향을 주지 않았다.\n2) 자몽쥬스와 병용투여를 권장하지 않는다.\n5. 기타' };
  value.sectionSources = { efficacy: 'product_permit', precautions: 'product_permit', storage: 'product_permit' };
  const topics = personalTopics(value);
  assert.deepEqual(topics.map(topic => topic.kind), ['use', 'sideEffect', 'food']);
  assert.match(topics[1].card.body, /모두에게 생기는 것은 아니에요/);
  assert.ok(topics[2].card.body.includes('자몽쥬스와 병용투여를 권장하지 않는다.'));
});

test('hard wording, document hunting and false comfort are rejected for personal questions', () => {
  const { lesson } = buildPersonalLesson(leaflet(), 1);
  const index = lesson.cards.findIndex(card => card.title.includes('함께 먹는 약'));
  const frame = quizFrames(lesson)![index];
  const good = { prompt: '집에 있는 약을 살펴요. 이 약과 함께 먹지 말라고 한 것은 무엇일까요?', options: [...frame.choices], answerIndex: 0, explanation: '이 약과 함께 먹지 말라고 해요.', misconception: '다른 약도 의사나 약사와 상의해요.', evidenceCardIndex: index, evidenceQuote: cardText(lesson, index) };
  assert.equal(fitsQuestionFormat(good, lesson), true);
  for (const bad of [{ prompt: '이 약과 함께 쓰는 약은 어느 항목에 나올까요?' }, { prompt: '설명서에 함께 먹지 말라고 적혀 있는 말은 무엇일까요?' }, { explanation: '병용 투여를 피해요.' }, { misconception: '먹지 말라는 뜻은 아니에요.' }, { prompt: `${'집에 있는 약을 하나하나 살펴보고 있어요. '.repeat(3)}함께 먹지 말라고 한 것은 무엇일까요?` }]) {
    assert.equal(fitsQuestionFormat({ ...good, ...bad }, lesson), false, JSON.stringify(bad));
  }
});

test('every choice any topic can produce satisfies the delivered quiz limits', () => {
  const drugs = ['와파린', '항응고제', '당뇨약', '통풍약', '관절염약', '알코올', '아스피린', '해열진통제', '진정제', '수면제', '이뇨제', '제산제', '리튬', '디곡신', '테오필린'];
  let checked = 0;
  for (const stop of drugs) for (const ask of drugs) {
    if (stop === ask) continue;
    const value = leaflet(); value.sections.interactions = `${stop}, 다른 약과 함께 복용하지 마십시오.\n\n${ask}, 기타 약을 복용하는 환자는 의사 또는 약사와 상의하십시오.`;
    for (const topic of personalTopics(value)) {
      const frame = topicFrame(topic.card)!;
      assert.notEqual(frame.choices[0], frame.choices[1]);
      for (const choice of frame.choices) assert.ok(choice.length >= 2 && choice.length <= 30, choice);
      if (topic.kind === 'interaction') checked++;
    }
  }
  assert.ok(checked > 150);
});

test('topics rotate on the Korean date and an unrelated card cannot supply choices', () => {
  assert.equal(dailyRotation(Date.parse('2026-11-29T14:59:59Z')) + 1, dailyRotation(Date.parse('2026-11-29T15:00:00Z')));
  assert.equal(topicFrame({ title: '이 약은 무엇에 쓰일까요?', body: '“가짜 효능”', takeaway: '임의' }), null);
});
