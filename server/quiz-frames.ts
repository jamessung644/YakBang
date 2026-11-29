import { lessons } from '../src/data/content';
import { cardText } from '../src/lib/quiz';
import type { Lesson } from '../src/types';
import { topicFrame } from './personal-topics';
import { publicQuizChoices, publicQuizFocus } from './quiz-choice-catalog';

export interface Frame {
  choices: readonly [string, string];
  focus?: string;
  /** A word the question must contain so that it is clear on its own. */
  mention?: string;
}

// Each personal frame corresponds to an identifiable fact in a complete,
// official section. Neither choice directs a person to take a clinical action.
export function personalFrame(card: Lesson['cards'][number]): Frame | null {
  const topic = topicFrame(card);
  if (topic) return topic;
  const { title, body } = card;
  if (title === '이 약의 성분 이름을 알아봐요' && /^식약처에 등록된 이 약의 성분명은 “[^”]+”입니다\.$/.test(body)) {
    return { choices: ['약에 들어 있는 성분 이름', '약을 판매할 때 쓰는 제품 이름'], focus: '원문의 성분 표기를 가족에게 보여 주는 상황에서 그 이름이 무엇을 가리키는지 묻기. 질문에 ‘성분명’으로 정답을 밝히지 않기.' };
  }
  if (title === '이 약은 어떤 약일까요?') {
    if (/동통\s*\(통증\)/.test(body) && body.includes('발열')) {
      return { choices: ['통증', '발열'], focus: '설명서에서 ‘동통’을 본 사람이 그 낱말의 뜻을 떠올리게 하기. 증상에 이 약을 먹을지 묻지 않기.' };
    }
    if (/일시적(?:인|으로)?\s*완화|일시적(?:인|으로)?\s*덜어/.test(body)) {
      return { choices: ['증상이 덜해지는 기간', '약을 보관할 수 있는 기간'], focus: '‘일시적인 완화’에서 짧다는 말이 무엇에 관한 것인지 묻기. 구체적인 시간이나 다른 효능을 단정하지 않기.' };
    }
  }
  if (title === '어디에 보관하면 될까요?') {
    if (body.includes('기밀용기') && body.includes('실온')) {
      return { choices: ['약을 두는 곳의 온도', '약을 담는 용기'], focus: '약이 담긴 용기 조건을 이미 확인한 상황을 먼저 제시하세요. 집에서 약을 둘 자리를 정할 때 남은 확인 항목 하나를 묻습니다. 질문에서 실온이나 온도를 말해 정답을 미리 주지 마세요. 기밀용기의 말뜻을 묻거나 다른 용기로 옮기라고 하지 마세요.' };
    }
    if (/어린이의?\s*손이\s*닿지\s*않/.test(body)) {
      if (body.includes('실온')) return { choices: ['어린이 손이 닿는지', '보관 장소의 온도'], focus: '실온을 확인한 뒤 어린이가 오는 집에서 추가로 확인할 보관 조건 하나를 묻기.' };
      if (body.includes('습기')) return { choices: ['어린이 손이 닿는지', '보관 장소에 습기가 차는지'], focus: '습기를 확인한 뒤 어린이가 오는 집에서 추가로 확인할 보관 조건 하나를 묻기.' };
    }
    if (/실온(?:에서|에|\s*보관)/.test(body)) {
      return { choices: ['약을 두는 곳의 온도', '약을 보관할 수 있는 기간'], focus: '집에서 보관 장소를 고를 때 ‘실온’이라는 말이 알려 주는 정보의 의미를 묻기. 온도 숫자를 덧붙이지 않기.' };
    }
  }
  if (title === '무엇을 주의해서 읽을까요?' && /이 약에 알레르기가 있는 사람은 복용하지/.test(body)) {
    return { choices: ['이 약에 알레르기가 있는지', '이 약을 처음 알게 된 날짜'], focus: '약의 주의 문구가 누구에게 해당하는지 확인할 때 필요한 정보를 구별하기. 복용 여부를 결정하는 문제가 되지 않도록 하기.' };
  }
  return null;
}

export function quizFrames(lesson: Lesson): Frame[] | null {
  const source = lessons.find(item => item.id === lesson.id);
  if (source) {
    const choices = publicQuizChoices[source.id];
    if (!choices || source.cards.some((_, index) => cardText(source, index) !== cardText(lesson, index))) return null;
    return choices.map((pair, index) => ({ choices: pair, focus: publicQuizFocus[source.id]?.[index] }));
  }
  if (!/^medicine-\d{6,12}$/.test(lesson.id)) return null;
  const frames = lesson.cards.map(personalFrame);
  return frames.every((frame): frame is Frame => frame !== null) ? frames : null;
}
