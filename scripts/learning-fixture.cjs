// Local UI examples using the same source cards served by each lesson.
const { lessons } = require('tsx/cjs/api').require('../src/data/content.ts', __filename);
const { material, itemSeq } = require('../verification/yakbang/personal-learning-live.json');
const publicLesson = lessons.find(lesson => lesson.id === 'grapefruit');

function quizFor(lesson, drafts) {
  const id = lesson.id === publicLesson.id ? 'quiz-fixture-public' : 'quiz-fixture-private';
  return {
    id, lessonId: lesson.id, generatedAt: '2026-11-19T00:00:00Z', model: 'browser-fixture', sourceDigest: 'a'.repeat(64),
    questions: drafts.map((draft, i) => ({ ...draft, id: id + '-q' + (i + 1), evidenceCardIndex: i })),
  };
}
const publicQuiz = quizFor(publicLesson, [
  {
    prompt: '자몽주스를 마시기 전에 약봉투에서 어떤 성분 이름을 살펴볼까요?',
    options: ['심바스타틴', '비타민 C'], answerIndex: 0,
    explanation: '심바스타틴은 자몽주스와 상호작용해요.',
    misconception: '약봉투에서 확인할 성분은 심바스타틴이에요.',
    evidenceQuote: '심바스타틴은 자몽주스와 상호작용해요.',
  }, {
    prompt: '새로 받은 약도 자몽의 영향을 받는지 무엇으로 확인할까요?',
    options: ['약을 받은 날짜', '약의 성분 이름'], answerIndex: 1,
    explanation: '같은 종류의 약도 성분에 따라 자몽의 영향이 달라요.',
    misconception: '약의 성분 이름을 기준으로 확인해요.',
    evidenceQuote: '같은 종류의 약도 성분별로 확인해야 해요.',
  },
]);
const personalQuiz = quizFor(material.lesson, [
  {
    prompt: '치통이 있을 때 이 약의 어떤 설명을 확인할까요?',
    options: ['어디에 쓰는 약인지', '어디에 보관할지'], answerIndex: 0,
    explanation: '이 약의 쓰임을 설명한 문장에 치통이 들어 있어요.',
    misconception: '약을 어디에 쓰는지는 효능 설명에서 확인해요.',
    evidenceQuote: '치통, 관절통, 류마티양 동통(통증)에 사용합니다',
  }, {
    prompt: '집에서 이 약을 둘 자리를 고를 때 무엇을 확인할까요?',
    options: ['약 상자의 색깔', '어린이 손이 닿는지'], answerIndex: 1,
    explanation: '어린이의 손이 닿지 않는 곳에 보관해요.',
    misconception: '자리를 고를 때 어린이의 손이 닿는지 살펴요.',
    evidenceQuote: '어린이의 손이 닿지 않는 곳에 보관하십시오.',
  },
]);
module.exports = { publicLesson, publicQuiz, personal: { itemSeq, material, quiz: personalQuiz } };
