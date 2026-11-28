import assert from 'node:assert/strict';
import test from 'node:test';
import {
  completeLesson,
  createProgress,
  parseProgress,
  recordAnswer,
  saveResume,
  toggleBookmark,
} from '../src/lib/progress';

test('unreadable storage and unsupported versions start fresh', () => {
  for (const raw of [null, '', '{broken', 'null', '[]', '{"version":2}', '{"version":1e99}']) {
    assert.deepEqual(parseProgress(raw), createProgress());
  }
  assert.deepEqual(parseProgress('x'.repeat(1_000_001)), createProgress());
});

test('valid fields survive alongside malformed nested storage', () => {
  const result = parseProgress(JSON.stringify({
    version: 1,
    completed: ['intro', 'intro', '', 12, null],
    bookmarks: ['grapefruit', {}, ' '],
    mistakes: ['correct', 'wrong', 'wrong'],
    answers: {
      correct: { correct: true, attempts: 2 },
      wrong: { correct: false, attempts: 1 },
      anotherWrong: { correct: false, attempts: 1 },
      invalid: { correct: 'false', attempts: 1 },
      negative: { correct: true, attempts: -1 },
    },
    studyDates: ['2026-11-06', '2026-11-06', '2026-02-30', '2026-1-1', null],
    resume: { lessonId: 'intro', cardIndex: -1 },
  }));
  assert.deepEqual(result.completed, ['intro']);
  assert.deepEqual(result.bookmarks, ['grapefruit']);
  assert.deepEqual(result.mistakes, ['wrong', 'anotherWrong']);
  assert.equal(result.answers.invalid, undefined);
  assert.equal(result.answers.negative, undefined);
  assert.deepEqual(result.studyDates, ['2026-11-06']);
  assert.equal(result.resume, null);
});

test('reserved keys cannot mutate prototypes', () => {
  const result = parseProgress('{"version":1,"answers":{"__proto__":{"correct":true,"attempts":1},"constructor":{"correct":true,"attempts":1},"q1":{"correct":true,"attempts":1}}}');
  assert.deepEqual(Object.keys(result.answers), ['q1']);
  assert.equal(Object.getPrototypeOf(result.answers), Object.prototype);
  assert.equal(Object.hasOwn(result.answers, '__proto__'), false);
  assert.equal(recordAnswer(result, '__proto__', true), result);
});

test('wrong answers enter review once and a correct retry removes them', () => {
  const original = createProgress();
  const wrong = recordAnswer(original, 'q1', false, '2026-11-06');
  const wrongAgain = recordAnswer(wrong, 'q1', false, '2026-11-06');
  const corrected = recordAnswer(wrongAgain, 'q1', true, '2026-11-07');
  assert.deepEqual(wrongAgain.mistakes, ['q1']);
  assert.deepEqual(wrongAgain.studyDates, ['2026-11-06']);
  assert.equal(corrected.answers.q1.attempts, 3);
  assert.equal(corrected.answers.q1.correct, true);
  assert.deepEqual(corrected.mistakes, []);
  assert.deepEqual(corrected.studyDates, ['2026-11-06', '2026-11-07']);
  assert.deepEqual(original, createProgress());
  assert.equal(wrong.answers.q1.attempts, 1);
});

test('completing twice does not inflate progress and clears resume', () => {
  const original = saveResume(createProgress(), 'intro', 1);
  const completed = completeLesson(original, 'intro', '2026-11-06');
  const repeated = completeLesson(completed, 'intro', '2026-11-06');
  assert.deepEqual(repeated.completed, ['intro']);
  assert.equal(repeated.resume, null);
  assert.deepEqual(repeated.studyDates, ['2026-11-06']);
  assert.deepEqual(original.resume, { lessonId: 'intro', cardIndex: 1 });
  assert.deepEqual(original.completed, []);
});

test('bookmarks toggle without changing prior state', () => {
  const original = createProgress();
  const saved = toggleBookmark(original, 'intro');
  const removed = toggleBookmark(saved, 'intro');
  assert.deepEqual(saved.bookmarks, ['intro']);
  assert.deepEqual(removed.bookmarks, []);
  assert.deepEqual(original.bookmarks, []);
});

test('resume survives serialization but invalid positions are rejected', () => {
  const saved = saveResume(createProgress(), 'intro', 2);
  assert.deepEqual(parseProgress(JSON.stringify(saved)), saved);
  for (const index of [-1, 1.5, Infinity, 10_001]) {
    assert.equal(saveResume(saved, 'intro', index), saved);
  }
});

test('default study date follows local calendar even when UTC day differs', () => {
  const OriginalDate = globalThis.Date;
  const instant = new OriginalDate('2026-11-05T17:30:00Z');
  class LocalMidnightDate extends OriginalDate {
    constructor() { super(instant.getTime()); }
    override getFullYear() { return 2026; }
    override getMonth() { return 10; }
    override getDate() { return 6; }
  }
  globalThis.Date = LocalMidnightDate as DateConstructor;
  try {
    assert.deepEqual(recordAnswer(createProgress(), 'q1', true).studyDates, ['2026-11-06']);
    assert.deepEqual(completeLesson(createProgress(), 'intro').studyDates, ['2026-11-06']);
  } finally {
    globalThis.Date = OriginalDate;
  }
});
