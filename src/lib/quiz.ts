import type { GeneratedQuiz, Lesson, QuizQuestion } from '../types';

export const QUIZ_QUESTION_COUNT = 2;
export type QuestionDraft = Omit<QuizQuestion, 'id'>;
const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, min: number, max: number): value is string => typeof value === 'string' && value.trim().length >= min && value.length <= max;

export function cardText(lesson: Lesson, index: number): string {
  const card = lesson.cards[index];
  return card ? `${card.title}\n${card.body}\n${card.takeaway}` : '';
}

/** Structural grounding checks are necessary, but do not establish clinical accuracy. */
export function parseQuestionDrafts(value: unknown, lesson: Lesson): QuestionDraft[] | null {
  if (!Array.isArray(value) || value.length !== QUIZ_QUESTION_COUNT) return null;
  const questions: QuestionDraft[] = [];
  for (const item of value) {
    if (!object(item) || !text(item.prompt, 8, 120)
      || !Array.isArray(item.options) || item.options.length !== 2
      || !item.options.every(option => text(option, 2, 85))
      || item.options[0].trim() === item.options[1].trim()
      || !Number.isInteger(item.answerIndex) || (item.answerIndex !== 0 && item.answerIndex !== 1)
      || !text(item.explanation, 8, 240) || !text(item.misconception, 8, 200)
      || typeof item.evidenceCardIndex !== 'number' || !Number.isInteger(item.evidenceCardIndex)
      || item.evidenceCardIndex < 0 || item.evidenceCardIndex >= lesson.cards.length
      || !text(item.evidenceQuote, 8, 240)
      || !cardText(lesson, item.evidenceCardIndex).includes(item.evidenceQuote)) return null;
    questions.push({ prompt: item.prompt.trim(), options: item.options.map(v => (v as string).trim()), answerIndex: item.answerIndex,
      explanation: item.explanation.trim(), misconception: item.misconception.trim(), evidenceCardIndex: item.evidenceCardIndex,
      evidenceQuote: item.evidenceQuote });
  }
  if (new Set(questions.map(q => q.prompt)).size !== QUIZ_QUESTION_COUNT
    || new Set(questions.map(q => q.evidenceCardIndex)).size !== QUIZ_QUESTION_COUNT) return null;
  return questions;
}

export function parseGeneratedQuiz(value: unknown, lesson: Lesson): GeneratedQuiz | null {
  if (!object(value) || !text(value.id, 5, 100) || !/^[a-zA-Z0-9_-]+$/.test(value.id)
    || value.lessonId !== lesson.id || !text(value.model, 1, 100)
    || !text(value.generatedAt, 10, 40) || !Number.isFinite(Date.parse(value.generatedAt))
    || typeof value.sourceDigest !== 'string' || !/^[a-f0-9]{64}$/.test(value.sourceDigest)) return null;
  const drafts = parseQuestionDrafts(value.questions, lesson);
  if (!drafts) return null;
  const questions = drafts.map((question, index) => ({ ...question, id: `${value.id}-q${index + 1}` }));
  if (!(value.questions as Record<string, unknown>[]).every((q, i) => q.id === questions[i].id)) return null;
  return { id: value.id, lessonId: lesson.id, generatedAt: value.generatedAt, model: value.model, sourceDigest: value.sourceDigest, questions };
}

export class QuizRequestError extends Error {
  constructor(message: string, public readonly retryable = true) { super(message); }
}

export async function requestQuiz(lesson: Lesson, signal: AbortSignal): Promise<GeneratedQuiz> {
  try {
    const response = await fetch('/api/quiz', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lessonId: lesson.id }), signal });
    const body: unknown = await response.json();
    if (!response.ok) throw new QuizRequestError(object(body) && text(body.message, 1, 200) ? body.message : '문제를 준비하지 못했어요. 잠시 후 다시 눌러주세요.', !object(body) || body.retryable !== false);
    const quiz = parseGeneratedQuiz(body, lesson);
    if (!quiz) throw new QuizRequestError('학습 자료와 문제를 대조하지 못했어요. 다시 준비할게요.');
    return quiz;
  } catch (error) {
    if (signal.aborted || error instanceof QuizRequestError) throw error;
    throw new QuizRequestError('연결이 원활하지 않아요. 잠시 후 다시 눌러주세요.');
  }
}
