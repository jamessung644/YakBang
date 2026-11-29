import type { GeneratedQuiz, Lesson } from '../src/types';
import { cardText } from '../src/lib/quiz';
import type { DrugDetail } from './medicine-service';
import { QuizServiceError } from './quiz-service';
import { personalFrame } from './quiz-frames';
import { personalTopics } from './personal-topics';

export interface PersonalLearningResult {
  lesson: Lesson;
  status: 'ready' | 'insufficient';
  reason?: string;
}
interface PersonalLearningOptions {
  now?: () => number;
  medicineService: { detail(itemSeq: string): Promise<DrugDetail> };
  quizService: { getQuizForLesson(lesson: Lesson): Promise<GeneratedQuiz> };
}
type EligibleSection = 'efficacy' | 'storage' | 'precautions';
const LABELS: Record<EligibleSection, string> = { efficacy: '이 약은 어떤 약일까요?', storage: '어디에 보관하면 될까요?', precautions: '무엇을 주의해서 읽을까요?' };
const INSUFFICIENT = '이 약의 공식 설명에서 짧고 완전한 학습 자료 두 가지를 찾지 못했어요. 설명을 임의로 줄여 문제를 만들지 않아요. 약 상세 정보에서 원문을 확인해 주세요.';
const DOSE_OR_SCHEDULE = /\d+(?:\.\d+)?\s*(?:mg|mcg|μg|µg|ml|밀리그램|밀리그람|마이크로그램|밀리리터|정|캡슐|회|알)|(?:1일|하루)\s*\d|식전|식후|복용\s*간격|투여\s*(?:량|간격)/i;
const INCOMPLETE = /\.\.\.|…|별첨|첨부\s*(?:파일|문서)|설명서\s*참조|정보\s*없음|해당\s*없음|<[^>]*>/;

/** Keep an entire patient-leaflet section, including all qualifications. Never slice medical prose. */
function readableSection(detail: DrugDetail, key: EligibleSection): string | null {
  const text = detail.sections?.[key];
  const source = detail.sectionSources?.[key];
  const permitStorage = key === 'storage' && source === 'product_permit';
  if (source !== 'patient_leaflet' && !permitStorage || typeof text !== 'string') return null;
  if (text.trim().length < (permitStorage ? 4 : 12) || text.length > 180 || INCOMPLETE.test(text)) return null;
  // A short dose or schedule can still appear in a warning. It belongs in the
  // full leaflet, not in this bounded medicine-familiarity exercise.
  if (DOSE_OR_SCHEDULE.test(text)) return null;
  return permitStorage ? `식약처의 보관 안내: ${text}` : text;
}

function ingredientCard(detail: DrugDetail): Lesson['cards'][number] | null {
  const label = detail.ingredientLabel;
  if (typeof label !== 'string' || label.trim().length < 2 || label.length > 130 || INCOMPLETE.test(label) || DOSE_OR_SCHEDULE.test(label)) return null;
  // A structured official label is not a summary of the long permit prose.
  // Preserve the complete list, including salts and combination components.
  return { title: '이 약의 성분 이름을 알아봐요', body: `식약처에 등록된 이 약의 성분명은 “${label}”입니다.`, takeaway: '성분 표기를 줄이거나 바꾸지 않았어요.' };
}

/** Changes once a day (Korean date), so reopening a medicine later brings other topics. */
export function dailyRotation(timestamp: number): number {
  return Math.floor((timestamp + 9 * 60 * 60_000) / 86_400_000);
}

export function buildPersonalLesson(detail: DrugDetail, rotation = 0): PersonalLearningResult {
  if (!detail || typeof detail.itemSeq !== 'string' || !/^\d{6,12}$/.test(detail.itemSeq) || typeof detail.itemName !== 'string' || !detail.itemName.trim()
    || detail.source !== '식품의약품안전처'
    || detail.sourceUrl !== `https://nedrug.mfds.go.kr/pbp/CCBBB01/getItemDetail?itemSeq=${detail.itemSeq}`) {
    throw new QuizServiceError('MEDICINE_SOURCE_INVALID', '선택한 약의 공식 출처를 확인하지 못했어요. 약을 다시 선택해 주세요.', 422, false);
  }
  const lesson: Lesson = {
    id: `medicine-${detail.itemSeq}`, category: '기본부터',
    title: '내 약과 조금 더 친해지기', subtitle: detail.itemName,
    minutes: 3, icon: 'pill', color: 'blue',
    intro: `${detail.itemName}의 공식 설명을 읽고 이해한 내용을 확인해요. 복용량을 정하는 학습은 아니에요.`,
    cards: [], sources: [{ label: `식품의약품안전처 · ${detail.itemName}`, url: detail.sourceUrl }],
  };
  if (detail.detailStatus !== 'available') return { lesson, status: 'insufficient', reason: INSUFFICIENT };
  // Meaningful facts first: use, other medicines, people, symptoms, drinks, activities.
  const topics = personalTopics(detail).map(topic => topic.card);
  if (topics.length >= 2) {
    const start = (rotation * 2) % topics.length;
    lesson.cards = [topics[start], topics[(start + 1) % topics.length]];
    return { lesson, status: 'ready' };
  }
  const used = new Set<string>();
  for (const key of ['efficacy', 'storage', 'precautions'] as const) {
    const body = readableSection(detail, key);
    if (!body || used.has(body)) continue;
    const card = { title: LABELS[key], body, takeaway: '식약처 공식 설명의 원문이에요.' };
    lesson.cards.push(card);
    if (cardText(lesson, lesson.cards.length - 1).length > 240) { lesson.cards.pop(); continue; }
    used.add(body);
  }
  // Prefer two complete official facts we can actually teach. If no such pair
  // exists, keep the original reading cards available without inventing a quiz.
  const teachable = lesson.cards.filter(card => personalFrame(card));
  const ingredient = ingredientCard(detail);
  if (topics.length === 1) {
    // The official text supports one new topic; pair it with the best remaining fact.
    // The use topic already covers efficacy, and an ingredient name is the last resort.
    const rest = teachable.filter(card => topics[0].title !== '이 약은 무엇에 쓰일까요?' || card.title !== LABELS.efficacy);
    const partner = rest[0] ?? ingredient;
    if (partner) { lesson.cards = [topics[0], partner]; return { lesson, status: 'ready' }; }
  }
  if (teachable.length < 2 && ingredient && !used.has(ingredient.body)) teachable.unshift(ingredient);
  lesson.cards = (teachable.length >= 2 ? teachable : lesson.cards).slice(0, 2);
  if (lesson.cards.length < 2) {
    if (ingredient && !used.has(ingredient.body)) lesson.cards.unshift(ingredient);
  }
  if (lesson.cards.length !== 2) {
    // Do not show one card as a complete two-card lesson or generate a generic substitute.
    lesson.cards = [];
    return { lesson, status: 'insufficient', reason: INSUFFICIENT };
  }
  return { lesson, status: 'ready' };
}

/** Only an exact product ID enters. No user identity, photo text, diagnosis or client-authored facts. */
export function createPersonalLearningService(options: PersonalLearningOptions) {
  async function getLesson(itemSeq: string): Promise<PersonalLearningResult> {
    if (typeof itemSeq !== 'string' || !/^\d{6,12}$/.test(itemSeq)) throw new QuizServiceError('INVALID_PRODUCT', '등록한 약을 다시 선택해 주세요.', 400, false);
    const detail = await options.medicineService.detail(itemSeq);
    if (detail?.itemSeq !== itemSeq) throw new QuizServiceError('MEDICINE_SOURCE_INVALID', '등록한 약과 공식 정보가 일치하지 않아요.', 422, false);
    return buildPersonalLesson(detail, dailyRotation((options.now ?? Date.now)()));
  }
  async function getQuiz(itemSeq: string): Promise<GeneratedQuiz> {
    const material = await getLesson(itemSeq);
    if (material.status !== 'ready') throw new QuizServiceError('PERSONAL_LESSON_INSUFFICIENT', material.reason ?? INSUFFICIENT, 422, false);
    return options.quizService.getQuizForLesson(material.lesson);
  }
  return { getLesson, getQuiz };
}
