import type { GeneratedQuiz, Progress, QuizSession } from '../types';
import { lessons } from '../data/content';
import { parseGeneratedQuiz, QUIZ_QUESTION_COUNT } from './quiz';

export const STORAGE_KEY = 'pillosuffer.learn.progress.v1';

const MAX_ITEMS = 1_000;
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function createProgress(): Progress {
  return {
    version: 1,
    completed: [],
    bookmarks: [],
    mistakes: [],
    answers: {},
    studyDates: [],
    resume: null,
    quizSessions: {},
    quizSets: {},
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 160
    && value.trim() === value
    && !RESERVED_KEYS.has(value);
}

function ids(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(isId))].slice(0, MAX_ITEMS);
}

function validIndex(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
}

export function parseQuizSession(value: unknown): QuizSession | null {
  if (!isRecord(value) || !isId(value.quizId) || !isId(value.model)
    || typeof value.sourceDigest !== 'string' || !/^[a-f0-9]{64}$/.test(value.sourceDigest)
    || !validIndex(value.questionIndex, QUIZ_QUESTION_COUNT - 1)
    || !(value.selection === null || validIndex(value.selection, 1))
    || typeof value.checked !== 'boolean' || typeof value.showSource !== 'boolean'
    || value.checked && (value.selection === null || value.showSource)
    || value.readingCard !== undefined && (value.readingCard !== true || value.selection !== null || value.checked || value.showSource)) return null;
  const { quizId, sourceDigest, model, questionIndex, selection, checked, showSource } = value;
  return {
    quizId, sourceDigest, model, questionIndex, selection, checked, showSource,
    ...(value.positionByCard === true ? { positionByCard: true } : {}),
    ...(value.readingCard ? { readingCard: true } : {}),
  };
}

export function sessionMatchesQuiz(session: QuizSession | undefined, quiz: GeneratedQuiz) {
  return session?.quizId === quiz.id && session.sourceDigest === quiz.sourceDigest && session.model === quiz.model;
}

export function beginQuiz(progress: Progress, quiz: GeneratedQuiz): Progress {
  const saved = progress.quizSessions[quiz.lessonId];
  if (sessionMatchesQuiz(saved, quiz)) {
    // Older sessions counted array slots, which can point to a different question.
    if (saved.positionByCard || quiz.questions.every((q, i) => q.evidenceCardIndex === i)) return progress;
  }
  return { ...progress, quizSessions: { ...progress.quizSessions, [quiz.lessonId]: {
    quizId: quiz.id, sourceDigest: quiz.sourceDigest, model: quiz.model, positionByCard: true,
    questionIndex: 0, selection: null, checked: false, showSource: false,
  } } };
}

function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 2000 || year > 9999 || month < 1 || month > 12 || day < 1) return false;
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year
    && parsed.getUTCMonth() === month - 1
    && parsed.getUTCDate() === day;
}

/** Calendar dates follow the learner's device, not UTC midnight. */
function localDate(): string {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function withStudyDate(previous: string[], requested?: string): string[] {
  const date = isDate(requested) ? requested : localDate();
  return [...new Set([...previous, date])].sort().slice(-MAX_ITEMS);
}

/** Recover valid fields independently; malformed or future formats start fresh. */
export function parseProgress(raw: string | null): Progress {
  const fresh = createProgress();
  if (!raw || raw.length > 1_000_000) return fresh;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== 1) return fresh;

    const answers: Progress['answers'] = {};
    if (isRecord(parsed.answers)) {
      for (const [id, value] of Object.entries(parsed.answers).slice(0, MAX_ITEMS)) {
        if (!isId(id) || !isRecord(value) || typeof value.correct !== 'boolean') continue;
        if (typeof value.attempts !== 'number'
          || !Number.isSafeInteger(value.attempts)
          || value.attempts < 1) continue;
        answers[id] = { correct: value.correct, attempts: Math.min(value.attempts, 1_000_000) };
      }
    }

    const mistakes = [...new Set([
      ...ids(parsed.mistakes),
      ...Object.entries(answers).filter(([, answer]) => !answer.correct).map(([id]) => id),
    ])].filter((id) => answers[id]?.correct !== true).slice(0, MAX_ITEMS);

    const resume = isRecord(parsed.resume)
      && isId(parsed.resume.lessonId)
      && typeof parsed.resume.cardIndex === 'number'
      && Number.isSafeInteger(parsed.resume.cardIndex)
      && parsed.resume.cardIndex >= 0
      && parsed.resume.cardIndex <= 10_000
      ? { lessonId: parsed.resume.lessonId, cardIndex: parsed.resume.cardIndex,
        ...(validIndex(parsed.resume.readCount, 10_000) ? { readCount: parsed.resume.readCount } : {}) }
      : null;

    const quizSets: Progress['quizSets'] = {};
    const quizSessions: Progress['quizSessions'] = {};
    if (isRecord(parsed.quizSets)) {
      for (const lesson of lessons) {
        const quiz = parseGeneratedQuiz(parsed.quizSets[lesson.id], lesson);
        if (!quiz) continue;
        quizSets[lesson.id] = quiz;
        const session = isRecord(parsed.quizSessions) && parseQuizSession(parsed.quizSessions[lesson.id]);
        if (session && sessionMatchesQuiz(session, quiz)) quizSessions[lesson.id] = session;
      }
    }

    return {
      version: 1,
      completed: ids(parsed.completed),
      bookmarks: ids(parsed.bookmarks),
      mistakes,
      answers,
      studyDates: Array.isArray(parsed.studyDates)
        ? [...new Set(parsed.studyDates.filter(isDate))].sort().slice(-MAX_ITEMS)
        : [],
      resume,
      quizSessions,
      quizSets,
    };
  } catch {
    return fresh;
  }
}

export function recordAnswer(
  progress: Progress,
  questionId: string,
  correct: boolean,
  date?: string,
): Progress {
  if (!isId(questionId)) return progress;
  const attempts = (progress.answers[questionId]?.attempts ?? 0) + 1;
  return {
    ...progress,
    answers: { ...progress.answers, [questionId]: { correct, attempts: Math.min(attempts, 1_000_000) } },
    mistakes: correct
      ? progress.mistakes.filter((id) => id !== questionId)
      : [...new Set([...progress.mistakes, questionId])],
    studyDates: withStudyDate(progress.studyDates, date),
  };
}

export function completeLesson(progress: Progress, id: string, date?: string): Progress {
  if (!isId(id)) return progress;
  const quizSessions = { ...progress.quizSessions };
  delete quizSessions[id];
  return {
    ...progress,
    completed: [...new Set([...progress.completed, id])],
    resume: progress.resume?.lessonId === id ? null : progress.resume,
    quizSessions,
    studyDates: withStudyDate(progress.studyDates, date),
  };
}

export function toggleBookmark(progress: Progress, id: string): Progress {
  if (!isId(id)) return progress;
  return {
    ...progress,
    bookmarks: progress.bookmarks.includes(id)
      ? progress.bookmarks.filter((item) => item !== id)
      : [...progress.bookmarks, id],
  };
}

export function saveResume(progress: Progress, lessonId: string, cardIndex: number, readCount?: number): Progress {
  if (!isId(lessonId) || !Number.isSafeInteger(cardIndex) || cardIndex < 0 || cardIndex > 10_000) {
    return progress;
  }
  return { ...progress, resume: { lessonId, cardIndex, ...(validIndex(readCount, 10_000) ? { readCount } : {}) } };
}

export function saveQuiz(progress: Progress, quiz: GeneratedQuiz): Progress {
  const previous = progress.quizSets[quiz.lessonId];
  if (previous?.id === quiz.id && previous.sourceDigest === quiz.sourceDigest && previous.model === quiz.model) return progress;
  const replacedIds = new Set(previous?.questions.map(q => q.id) ?? []);
  return {
    ...(progress.quizSessions[quiz.lessonId] ? beginQuiz(progress, quiz) : progress),
    quizSets: { ...progress.quizSets, [quiz.lessonId]: quiz },
    mistakes: progress.mistakes.filter(id => !replacedIds.has(id)),
    answers: Object.fromEntries(Object.entries(progress.answers).filter(([id]) => !replacedIds.has(id))),
  };
}
