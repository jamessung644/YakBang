export interface Source {
  label: string;
  url: string;
}
export type Category = '기본부터' | '음식과 약' | '영양제와 약';
export interface Lesson {
  id: string;
  category: Category;
  title: string;
  subtitle: string;
  minutes: number;
  icon: 'pill' | 'citrus' | 'leaf' | 'milk' | 'search' | 'clipboard';
  color: 'blue' | 'orange' | 'green' | 'purple';
  intro: string;
  cards: { title: string; body: string; takeaway: string }[];
  sources: Source[];
}
export interface QuizQuestion {
  id: string;
  prompt: string;
  options: string[];
  answerIndex: number;
  explanation: string;
  misconception: string;
  evidenceCardIndex: number;
  evidenceQuote: string;
}
export interface GeneratedQuiz {
  id: string;
  lessonId: string;
  generatedAt: string;
  model: string;
  sourceDigest: string;
  questions: QuizQuestion[];
}
export interface QuizSession {
  quizId: string;
  sourceDigest: string;
  model: string;
  questionIndex: number;
  positionByCard?: true;
  readingCard?: true;
  selection: number | null;
  checked: boolean;
  showSource: boolean;
}
export interface Interaction {
  id: string;
  drug: string;
  drugAliases: string[];
  food: string;
  foodAliases: string[];
  title: string;
  explanation: string;
  action: string;
  source: Source;
  lessonId?: string;
}
export interface Progress {
  version: 1;
  completed: string[];
  bookmarks: string[];
  mistakes: string[];
  answers: Record<string, { correct: boolean; attempts: number }>;
  studyDates: string[];
  resume: { lessonId: string; cardIndex: number; readCount?: number } | null;
  quizSessions: Record<string, QuizSession>;
  quizSets: Record<string, GeneratedQuiz>;
}
