import type { Lesson, Progress } from '../types';
import { createProgress, parseQuizSession, saveResume } from './progress';

// Keep medicine names, product identifiers, question text and answer history out of browser storage.
// Only restore after the current account's medicine list and official lesson have been fetched.
export async function personalResumeKey(owner: string, itemSeq: string): Promise<string | null> {
  try {
    const bytes = new TextEncoder().encode(JSON.stringify([owner, itemSeq]));
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return 'yakbang.lesson.' + Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
  } catch { return null; }
}

export function readPersonalResume(key: string | null, lesson: Lesson): Progress {
  let progress = createProgress();
  if (!key) return progress;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw || raw.length > 1024) return progress;
    const value = JSON.parse(raw);
    if (value?.version !== 1) return progress;
    if (Number.isInteger(value.cardIndex) && value.cardIndex >= 0 && value.cardIndex < lesson.cards.length) {
      progress = saveResume(progress, lesson.id, value.cardIndex, value.readCount);
    }
    const session = parseQuizSession(value.quiz);
    if (session) progress.quizSessions[lesson.id] = session;
  } catch { /* Private browsing can disable storage. The lesson still works in memory. */ }
  return progress;
}

export function writePersonalResume(key: string | null, lessonId: string, progress: Progress) {
  if (!key) return;
  try {
    const reading = progress.resume?.lessonId === lessonId ? progress.resume : null;
    const quiz = progress.quizSessions[lessonId];
    if (!reading && !quiz) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify({ version: 1, cardIndex: reading?.cardIndex, readCount: reading?.readCount, quiz }));
  } catch { /* Keep the current in-memory lesson usable. */ }
}
