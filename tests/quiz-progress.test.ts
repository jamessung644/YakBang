import assert from 'node:assert/strict';
import test from 'node:test';
import { lessons } from '../src/data/content';
import { beginQuiz, completeLesson, createProgress, parseProgress, recordAnswer, saveQuiz, saveResume } from '../src/lib/progress';
import { personalResumeKey } from '../src/lib/personal-quiz-resume';
import { parseGeneratedQuiz, QuizRequestError, requestQuiz } from '../src/lib/quiz';
import type { GeneratedQuiz } from '../src/types';

const lesson = lessons[0];
function fixture(id = 'quiz-test'): GeneratedQuiz {
  return { id, lessonId: lesson.id, model: 'test-only', sourceDigest: 'a'.repeat(64), generatedAt: '2026-11-06T00:00:00Z',
    questions: lesson.cards.map((card, index) => ({ id: `${id}-q${index + 1}`, prompt: '학습 카드의 내용으로 알맞은 것은 무엇인가요?', options: ['약 성분을 확인해요', '모든 약이 같아요'], answerIndex: 0,
      explanation: card.body, misconception: '모든 약에 같은 내용을 적용할 수는 없어요.', evidenceCardIndex: index, evidenceQuote: card.body,
    })).map((question, index) => ({ ...question, prompt: `${index + 1}번째 ${question.prompt}` })) };
}

test('generated question identity and review survive serialization; replacing changed material removes obsolete references', () => {
  const first = fixture();
  const saved = recordAnswer(saveQuiz(createProgress(), first), first.questions[0].id, false, '2026-11-06');
  const restored = parseProgress(JSON.stringify(saved));
  assert.deepEqual(restored.quizSets[lesson.id], first);
  assert.deepEqual(restored.mistakes, [first.questions[0].id]);
  assert.equal(saveQuiz(restored, first), restored);
  const second = fixture('quiz-replacement');
  const replaced = saveQuiz(restored, second);
  assert.deepEqual(replaced.mistakes, []);
  assert.equal(replaced.answers[first.questions[0].id], undefined);
  assert.deepEqual(replaced.quizSets[lesson.id], second);
});

test('persisted AI question tampering, duplicated answers and invented evidence cannot be restored', () => {
  assert.ok(parseGeneratedQuiz(fixture(), lesson));
  for (const tamper of [
    (quiz: GeneratedQuiz) => { quiz.questions[0].evidenceQuote = '자료에 없는 근거 문장을 꾸며낸 경우입니다.'; },
    (quiz: GeneratedQuiz) => { quiz.questions[0].id = 'forged-id'; },
    (quiz: GeneratedQuiz) => { quiz.questions[0].options[1] = quiz.questions[0].options[0]; },
    (quiz: GeneratedQuiz) => { quiz.questions[0].evidenceCardIndex = 1; },
  ]) {
    const changed = fixture(); tamper(changed);
    assert.equal(parseGeneratedQuiz(changed, lesson), null);
    const stored = { ...createProgress(), quizSets: { [lesson.id]: changed } };
    assert.deepEqual(parseProgress(JSON.stringify(stored)).quizSets, {});
  }
});

test('in-progress quiz survives storage, another lesson and returning from a help card until explicitly finished', () => {
  const quiz = fixture();
  const progress = beginQuiz(saveQuiz(createProgress(), quiz), quiz);
  const inHelp = { ...progress.quizSessions[lesson.id], questionIndex: 1, selection: 0, showSource: true };
  progress.quizSessions[lesson.id] = inHelp;
  const restored = parseProgress(JSON.stringify(saveResume(progress, lessons[1].id, 1, 2)));
  assert.deepEqual(restored.quizSessions[lesson.id], inHelp);
  assert.equal(beginQuiz(restored, quiz), restored);
  assert.deepEqual(completeLesson(restored, lessons[1].id).quizSessions[lesson.id], inHelp);
  const finished = completeLesson(restored, lesson.id);
  assert.equal(finished.quizSessions[lesson.id], undefined);
  assert.equal(beginQuiz(finished, quiz).quizSessions[lesson.id].questionIndex, 0);
  assert.deepEqual(finished.resume, restored.resume);
});

test('a different generated set, changed source or changed model starts a clean first question', () => {
  const quiz = fixture();
  const progress = beginQuiz(saveQuiz(createProgress(), quiz), quiz);
  progress.quizSessions[lesson.id] = { ...progress.quizSessions[lesson.id], questionIndex: 1, checked: true, selection: 1 };
  for (const replacement of [fixture('quiz-second'), { ...quiz, model: 'other-model' }, { ...quiz, sourceDigest: 'b'.repeat(64) }]) {
    const changed = saveQuiz(progress, replacement);
    const session = changed.quizSessions[lesson.id];
    assert.deepEqual([session.questionIndex, session.selection, session.checked, session.showSource], [0, null, false, false]);
    assert.deepEqual(parseProgress(JSON.stringify(changed)), changed);
  }
});

test('a learner can leave between the first answer and the second reading without skipping the reading', () => {
  const quiz = fixture();
  const progress = beginQuiz(saveQuiz(createProgress(), quiz), quiz);
  const reading = { ...progress.quizSessions[lesson.id], questionIndex: 1, readingCard: true as const };
  const checkpoint = { ...progress, quizSessions: { [lesson.id]: reading } };
  assert.deepEqual(parseProgress(JSON.stringify(checkpoint)).quizSessions[lesson.id], reading);
  const invalid = { ...reading, checked: true, selection: 0 };
  assert.deepEqual(parseProgress(JSON.stringify({ ...progress, quizSessions: { [lesson.id]: invalid } })).quizSessions, {});
});

test('a legacy array position in a reversed quiz cannot apply an old choice to a different card', () => {
  const quiz = fixture();
  quiz.questions.reverse().forEach((question, i) => { question.id = `${quiz.id}-q${i + 1}`; });
  const progress = saveQuiz(createProgress(), quiz);
  progress.quizSessions[lesson.id] = {
    quizId: quiz.id, sourceDigest: quiz.sourceDigest, model: quiz.model,
    questionIndex: 1, checked: true, selection: 0, showSource: false,
  };
  const oldProgress = parseProgress(JSON.stringify(progress));
  const restarted = beginQuiz(oldProgress, quiz);
  const first = restarted.quizSessions[lesson.id];
  assert.deepEqual([first.questionIndex, first.checked, first.selection], [0, false, null]);
  const newProgress = parseProgress(JSON.stringify(restarted));
  newProgress.quizSessions[lesson.id] = { ...newProgress.quizSessions[lesson.id], questionIndex: 1, checked: true, selection: 0 };
  assert.equal(beginQuiz(newProgress, quiz), newProgress);
});

test('legacy storage starts from its reading card and corrupt quiz positions never restore', () => {
  const quiz = fixture();
  const progress = beginQuiz(saveQuiz(createProgress(), quiz), quiz);
  const session = progress.quizSessions[lesson.id];
  for (const invalid of [{ quizId: 'other-quiz' }, { questionIndex: 2 }, { questionIndex: -1 }, { selection: 2 }, { checked: true }, { selection: 0, checked: true, showSource: true }]) {
    const stored = { ...progress, quizSessions: { [lesson.id]: { ...session, ...invalid } } };
    assert.deepEqual(parseProgress(JSON.stringify(stored)).quizSessions, {});
  }
  const legacy = { ...progress, quizSessions: undefined, resume: { lessonId: lesson.id, cardIndex: 1 } };
  assert.deepEqual(parseProgress(JSON.stringify(legacy)).resume, legacy.resume);
  assert.deepEqual(parseProgress(JSON.stringify(legacy)).quizSessions, {});
});

test('temporary private lesson keys isolate both account and medicine and expose neither identifier', async () => {
  const owner = 'fixture-account-one';
  const product = '9876543210';
  const key = await personalResumeKey(owner, product);
  assert.match(key!, /^yakbang\.lesson\.[a-f0-9]{64}$/);
  assert.ok(!key!.includes(product) && !key!.includes(owner));
  assert.equal(await personalResumeKey(owner, product), key);
  assert.notEqual(await personalResumeKey('fixture-account-two', product), key);
  assert.notEqual(await personalResumeKey(owner, '9876543211'), key);
});

test('API retry flags are retained and raw network or HTML response details stay out of learner messages', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => Response.json({ message: '지금은 문제 기능을 사용할 수 없어요.', retryable: false }, { status: 503 });
    await assert.rejects(requestQuiz(lesson, new AbortController().signal), (e: unknown) => e instanceof QuizRequestError && e.retryable === false);
    globalThis.fetch = async () => { throw new Error('private transport detail'); };
    await assert.rejects(requestQuiz(lesson, new AbortController().signal), (e: unknown) => e instanceof QuizRequestError && !e.message.includes('private') && /연결/.test(e.message));
    globalThis.fetch = async () => new Response('<html>internal details</html>');
    await assert.rejects(requestQuiz(lesson, new AbortController().signal), (e: unknown) => e instanceof QuizRequestError && !e.message.includes('internal'));
  } finally { globalThis.fetch = originalFetch; }
});
