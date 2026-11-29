import type { Lesson } from '../src/types';
import type { DrugDetail } from './medicine-service';

/**
 * Turns the official text of one product into short, quotable facts.
 * Only an exact, self-contained list item is quoted; a qualified item ("심한 고혈압",
 * "과량의 알코올") is never reduced to its noun. Every card says the list continues.
 * The two answer choices are fixed here, so the model cannot invent a medical option.
 */
export type TopicKind = 'use' | 'interaction' | 'people' | 'food' | 'sideEffect' | 'activity';
type Card = Lesson['cards'][number];
export interface Topic { kind: TopicKind; card: Card }
export interface TopicFrame { choices: readonly [string, string]; focus: string; mention: string }

const TITLES: Record<TopicKind, string> = {
  use: '이 약은 무엇에 쓰일까요?',
  interaction: '함께 먹는 약을 확인해요',
  people: '나이가 많은 분은 무엇을 확인할까요?',
  food: '먹고 마실 때 무엇을 살필까요?',
  sideEffect: '먹은 뒤 몸을 살펴봐요',
  activity: '먹은 뒤 언제 조심할까요?',
};
const TAKEAWAY = '식약처 공식 설명의 일부예요. 전체 설명도 함께 확인하세요.';

/**
 * Plain Korean shown next to an official word, which is always kept. These are
 * general word meanings written for this app and still need a pharmacist's review.
 * A hard word without an entry here is not used in a question.
 */
const GLOSS: Record<string, string> = {
  와파린: '피가 굳는 것을 막는 약', 항응고제: '피가 굳는 것을 막는 약', 알코올: '술', 해열진통제: '열을 내리고 아픔을 줄이는 약',
  진정제: '긴장을 가라앉히는 약', 이뇨제: '소변을 늘리는 약', 리튬: '기분을 조절하는 약', 디곡신: '심장약', 테오필린: '숨길을 넓히는 약',
  당뇨약: '', 통풍약: '', 관절염약: '', 아스피린: '', 수면제: '', 제산제: '위산을 줄이는 약',
  어지러움: '', 졸음: '', 두드러기: '', 가려움: '', 설사: '', 변비: '', 두통: '머리 아픔', 발진: '피부에 돋는 것', 구역: '토할 것 같은 느낌',
  구토: '토함', 식욕부진: '입맛이 없음', 황달: '피부나 눈 흰자가 노래짐', 호흡곤란: '숨쉬기 힘듦',
};
const plain = (word: string) => GLOSS[word] ? `${word}(${GLOSS[word]})` : word;
const hasFinal = (word: string) => { const code = word.charCodeAt(word.length - 1) - 0xac00; return code >= 0 && code < 11172 && code % 28 !== 0; };
const josa = (word: string, withFinal: string, without: string) => hasFinal(word.replace(/\([^)]*\)$/, '')) ? withFinal : without;
/** One numbered section of a permit document. */
function permitSection(detail: DrugDetail, heading: RegExp): string {
  if (detail.sectionSources?.precautions !== 'product_permit') return '';
  const text = `\n${detail.sections.precautions ?? ''}`;
  const match = heading.exec(text);
  if (!match) return '';
  const rest = text.slice(match.index + match[0].length);
  const end = rest.search(/\n\s*\d+\.\s/);
  return end < 0 ? rest : rest.slice(0, end);
}
const flat = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();
const lines = (text: string | null | undefined) => (text ?? '').split(/\n+|(?<=(?:십시오|니다)\.)\s+/).map(flat).filter(Boolean);
const withoutParentheses = (text: string) => {
  let previous = '';
  while (previous !== text) { previous = text; text = text.replace(/\([^()]*\)|\[[^[\]]*\]/g, ''); }
  return text;
};
/** Split a list on commas, but not on commas inside parentheses. */
function items(text: string): string[] {
  const result: string[] = [];
  let depth = 0; let current = '';
  for (const char of text) {
    if ('([（'.includes(char)) depth++;
    if (')]）'.includes(char)) depth = Math.max(0, depth - 1);
    if (char === ',' && depth === 0) { result.push(current.trim()); current = ''; } else current += char;
  }
  return [...result, current.trim()].filter(Boolean);
}

// ---------- what it is used for ----------
// Order matters: a specific disease is tried before conditions that often appear
// only as a patient's background (for example diabetes in a statin indication).
// The label must be found literally; the broader pattern only rules a word out as a contrast.
const USES: [label: string, pattern: RegExp, plain: string][] = [
  ['고콜레스테롤혈증', /콜레스테롤|고지혈|지질혈/, '높은 콜레스테롤'], ['혈전', /혈전/, '피가 굳어 생긴 덩어리'], ['위식도 역류질환', /위식도|역류/, '위 내용물이 거꾸로 올라오는 병'],
  ['갑상선기능저하증', /갑상/, '갑상선 호르몬이 부족한 병'], ['골다공증', /골다공/, '뼈가 약해지는 병'], ['전립선비대증', /전립/, '커진 전립선'], ['전립샘비대증', /전립/, '커진 전립선'],
  ['우울증', /우울/, '우울증'], ['불면증', /불면/, '잠을 못 자는 것'], ['천식', /천식/, '천식'], ['변비', /변비/, '변비'], ['설사', /설사/, '설사'],
  ['당뇨병', /당뇨|혈당/, '높은 혈당'], ['고혈압', /혈압/, '높은 혈압'], ['협심증', /협심증|심근/, '가슴이 조이듯 아픈 병'], ['소화불량', /소화|체함|위부팽만/, '소화가 안 되는 것'],
  ['알레르기성 비염', /비염/, '알레르기 콧병'], ['알레르기비염', /비염/, '알레르기 콧병'], ['두드러기', /두드러기/, '두드러기'],
  ['기침', /기침|기관지/, '기침'], ['콧물', /콧물/, '콧물'], ['두통', /두통|통증|동통|진통/, '머리 아픔'], ['편두통', /두통|통증|동통/, '편두통'], ['발열', /발열|해열/, '열'],
  ['근육통', /근육통|통증|동통/, '근육 아픔'], ['관절통', /관절/, '관절 아픔'], ['속쓰림', /속쓰림|위산/, '속쓰림'], ['통풍', /통풍/, '통풍'],
  ['요실금', /요실금|빈뇨|방광/, '소변이 새는 것'], ['빈뇨', /요실금|빈뇨|방광/, '소변이 잦은 것'], ['위궤양', /궤양|위염/, '위가 헌 병'], ['위염', /궤양|위염/, '위염'], ['골관절염', /관절/, '관절염'], ['신경병증성 통증', /통증/, '신경 때문에 아픈 것'],
];
const USE_GROUPS: RegExp[] = [/콜레스테롤|혈전/, /위식도|소화불량|속쓰림|위궤양|위염/, /변비|설사/, /당뇨/, /고혈압|협심증/, /비염|두드러기|콧물/, /두통|발열|근육통|관절|통풍|신경병증/, /기침|천식/, /전립|요실금|빈뇨/, /우울|불면/, /갑상/, /골다공/];
const groupOf = (label: string) => USE_GROUPS.findIndex(group => group.test(label));
// Conditions an older reader is likely to keep several medicines for.
const USE_CONTRASTS = ['고혈압', '당뇨병', '고콜레스테롤혈증', '소화불량', '관절통'];
const plainUse = (label: string) => USES.find(([name]) => name === label)![2];

function officialUse(detail: DrugDetail): string | null {
  // "…하는 사람의 다음 증상 :" describes a constitution first; the indications follow it.
  const bare = withoutParentheses(flat(detail.sections.efficacy)).replace(/^.*(?:사람|환자)의 다음 증상\s*:/, '');
  // A qualified word (급성통풍) is not shortened. A disease that only describes the patient
  // ("당뇨병을 가진", "협심증에서 혈전 생성 억제", "고혈압 환자의") is not a use. The first use written wins.
  const background = '(?!\\s*(?:경향|환자|에서|에 대한|에 의한|에 따른|으로 인한|로 인한|성(?:\\s|$)|(?:이나|과|와|및|또는)[^,.]{0,20}환자|(?:을|를|이|가)\\s*(?:동반|가진|있는|앓|수반)|의\\s*(?:병력|과거력|가족력|위험인자)))';
  let best: { label: string; at: number } | null = null;
  for (const [label] of USES) {
    const pattern = label === '당뇨병' ? '(?:^|[^가-힣])당뇨병(?:\\s*환자)?(?:의|에서)?\\s*(?:혈당|치료)'
      : label === '천식' ? `(?:^|[^가-힣])천식(?:\\s*환자의\\s*치료|${background})`
      : /^전립/.test(label) ? label
      // "고콜레스테롤혈증 … 환자의 상승된 콜레스테롤 감소" is itself the use.
      : label === '고콜레스테롤혈증' ? '(?:^|[^가-힣])고콜레스테롤혈증(?!\\s*(?:(?:을|를|이|가)?\\s*(?:동반|가진)|의\\s*(?:병력|가족력)))'
      : label === '혈전' ? `혈전${background}`
      : label === '고혈압' ? `(?:^|[^가-힣]|본태(?:성)?)고혈압${background}`
      : `(?<!(?:질환|환자)의 |인한 |따른 )(?:^|(?<=[^가-힣]))${label}${background}`; // "장 질환의 소화불량" is not 소화불량 in general
    const at = bare.search(new RegExp(pattern));
    if (at >= 0 && (!best || at < best.at)) best = { label, at };
  }
  return best?.label ?? null;
}
function useTopic(detail: DrugDetail): Topic | null {
  const full = flat(detail.sections.efficacy);
  const label = officialUse(detail);
  if (!label) return null;
  const possible = USE_CONTRASTS.filter(other => groupOf(other) !== groupOf(label) && !USES.find(([name]) => name === other)![1].test(full));
  if (!possible.length) return null;
  const contrast = possible[Number(detail.itemSeq) % possible.length];
  const meaning = plainUse(label);
  return { kind: 'use', card: card('use', `식약처가 허가한 이 약의 쓰임에 “${label}”${meaning === label ? josa(label, '이', '가') : `(${meaning})${josa(label, '이', '가')}`} 들어 있어요. 내게 처방한 까닭은 의사나 약사에게 확인해요.`, `허가된 쓰임 전체에 “${plainUse(contrast)}”에 해당하는 말은 없어요.`) };
}

// ---------- people ----------
// Only the group this app is for. Pregnancy, breast-feeding and infant items stay in the full leaflet.
const elder = (item: string) => /^(?:고령자|노인)(?:\(노인\))?(?:\s*\([^)]*(?:항|참[조고])[^)]*\))?$/.test(item.replace(/^이 약을 복용하기 전에 /, '').trim());
function peopleTopic(detail: DrugDetail): Topic | null {
  const source = detail.sectionSources?.precautions;
  let avoid = ''; let own = '';
  if (source === 'patient_leaflet') {
    for (const line of lines(detail.sections.precautions)) {
      const stop = /^(.+?)(?:은|는) 이 약을 복용하지 마십시오/.exec(line);
      const ask = /^(.+?)(?:은|는) ?의사 또는 약사와 상의하십시오/.exec(line);
      if (stop) avoid += `, ${stop[1]}`;
      if (ask) own += `, ${ask[1]}`;
    }
  } else if (source === 'product_permit') {
    const block = (heading: RegExp) => permitSection(detail, heading).split('\n')
      .map(line => flat(line).replace(/^(?:\d+\)|\(\d+\)|[①-⑳]|-|ㆍ|•)\s*/, '')).filter(Boolean).join(', ');
    avoid = block(/다음\s*(?:의\s*)?환자(?:에는|에게는)\s*투여하지\s*말\s*것\.?/);
    own = block(/다음\s*(?:의\s*)?환자(?:에는|에게는)\s*신중히\s*투여할\s*것\.?/);
  } else return null;
  if (!items(own).some(elder) || /고령|노인/.test(avoid)) return null;
  return { kind: 'people', card: card('people', source === 'patient_leaflet'
    ? '이 약을 먹기 전에 “고령자(나이가 많은 분)”는 의사나 약사와 상의하라고 식약처 설명에 적혀 있어요.'
    : '“고령자(나이가 많은 분)”에게는 이 약을 신중히, 곧 조심해서 쓰라고 식약처 설명에 적혀 있어요.') };
}

// ---------- interactions (patient leaflet only) ----------
const FAMILIAR = ['와파린', '항응고제', '당뇨약', '통풍약', '관절염약', '알코올', '아스피린', '해열진통제', '진정제', '수면제', '이뇨제', '제산제', '리튬', '디곡신', '테오필린'];
function interactionTopic(detail: DrugDetail): Topic | null {
  if (detail.sectionSources?.interactions !== 'patient_leaflet') return null;
  const avoid: string[] = []; const consult: string[] = [];
  for (const line of lines(detail.sections.interactions)) {
    const stop = /^(.+?)(?:와|과|을|를) ?(?:이 약을 |이 약과 )?함께 (?:이 약을 )?복용하지 마십시오/.exec(line);
    const ask = /^(.+?)(?:와|과|을|를) ?(?:함께 )?(?:복용|투여)(?:하는|한| ?시)[^,]*상의하십시오/.exec(line);
    if (stop) avoid.push(...items(stop[1])); else if (ask) consult.push(...items(ask[1]));
  }
  const pick = (list: string[], other: string[]) => FAMILIAR.find(name => list.some(item => item.replace(/^이 약을 복용하기 전에 /, '') === name) && !other.join(',').includes(name));
  const ask = pick(consult, avoid); const stop = pick(avoid, consult);
  // Both options are named in this leaflet, so neither is presented as safe.
  if (ask && stop) return { kind: 'interaction', card: card('interaction', `“${plain(stop)}”${josa(stop, '은', '는')} 이 약과 함께 먹지 말라고 해요. “${plain(ask)}”${josa(ask, '을', '를')} 먹고 있다면 의사나 약사와 상의하라고 해요. 다른 약도 있으니 전체 설명을 봐요.`) };
  return null; // "Ask the pharmacist" must never be the wrong option.
}

// ---------- food and drink ----------
const everything = (detail: DrugDetail) => Object.values(detail.sections).map(flat).join(' ');
function foodTopic(detail: DrugDetail): Topic | null {
  for (const key of ['precautions', 'interactions'] as const) {
    if (detail.sectionSources?.[key] !== 'patient_leaflet') continue;
    if (lines(detail.sections[key]).some(line => /^(?:이 약(?:을|의)? )?복용 중(?:에|에는)?(?:는)? 음주하지 마십시오\.?$/.test(line))) {
      return { kind: 'food', card: card('food', '이 약은 “복용 중”에 술을 마시지 말라고 식약처 설명에 적혀 있어요. 약을 삼킬 때만이 아니라 약을 먹는 기간을 말해요.') };
    }
  }
  if (detail.sectionSources?.precautions === 'product_permit') {
    // A whole sentence with its own conclusion; never part of one, and never one with a dose.
    for (const raw of (detail.sections.precautions ?? '').split(/\n+|(?<=다\.)\s+/)) {
      const sentence = flat(raw).replace(/^(?:\d+\)|\(\d+\)|[①-⑳]|-|ㆍ|•)\s*/, '');
      if (sentence.length > 130 || /\d/.test(sentence)) continue;
      const grapefruit = /자몽/.test(sentence) && /(?:피해야 한다|권장하지 않는다|병용하지 않는다)\.$/.test(sentence) && !/음주|알코올/.test(sentence);
      const alcohol = /^음주 및 알코올이 포함되어 있는 약물의 복용을 피해야 한다\.$/.test(sentence);
      if (grapefruit && !/오렌지/.test(everything(detail)) || alcohol && !/카페인/.test(everything(detail))) {
        return { kind: 'food', card: card('food', `식약처 설명에 이렇게 적혀 있어요. “${sentence}” 궁금하면 의사나 약사에게 물어봐요.`, `설명 전체에 “${grapefruit ? '오렌지' : '카페인'}”이라는 말은 없어요.`.replace('오렌지”이라는', '오렌지”라는')) };
      }
    }
  }
  return null;
}

// ---------- side effects ----------
// Everyday words first; a glossed word is used only when none of them is listed.
const SYMPTOMS = ['어지러움', '졸음', '두드러기', '가려움', '설사', '변비', '두통', '구토', '발진', '구역', '식욕부진', '황달', '호흡곤란'];
function sideEffectTopic(detail: DrugDetail): Topic | null {
  const efficacy = flat(detail.sections.efficacy);
  const label = officialUse(detail);
  if (!label) return null; // The other option is what this same medicine is used for.
  let term: string | undefined;
  let stop = false;
  if (detail.sectionSources?.sideEffects === 'patient_leaflet') {
    for (const line of lines(detail.sections.sideEffects)) {
      const match = /^(.+?)(?: 등)?(?:이|가) ?나타나는 경우 (?:즉시 )?복용을 (?:즉각 )?중지하고 의사 또는 약사와 상의하십시오/.exec(line);
      if (!match || match[1].includes(label)) continue;
      const listed = new Set(items(match[1]).map(item => item.trim()));
      term = SYMPTOMS.find(symptom => listed.has(symptom) && !efficacy.includes(symptom));
      if (term) { stop = true; break; }
    }
  } else {
    const section = flat(permitSection(detail, /\n\s*\d+\.\s*(?:약물\s*)?이상\s*반응[^\n]*/));
    if (section.includes(label)) return null;
    term = SYMPTOMS.find(symptom => new RegExp(`(?:^|[,:：]\\s?)${symptom}(?=[,.]|$)`).test(section) && !efficacy.includes(symptom));
  }
  if (!term) return null;
  return { kind: 'sideEffect', card: card('sideEffect', `이 약을 먹은 뒤 살필 증상에 “${plain(term)}”${josa(term, '이', '가')} 있어요. ${stop ? '나타나면 먹는 것을 멈추고 의사나 약사와 상의하라고 해요.' : '모두에게 생기는 것은 아니에요. 걱정되면 의사나 약사에게 물어봐요.'}`, `“${plainUse(label)}”${josa(plainUse(label), '은', '는')} 이 약의 쓰임에 있고, 먹은 뒤 살필 증상 목록에는 없어요.`) };
}

// ---------- activities ----------
function activityTopic(detail: DrugDetail): Topic | null {
  if (detail.sectionSources?.precautions !== 'patient_leaflet') return null;
  if (/햇빛|햇볕|광과민|광민감|자외선/.test(everything(detail))) return null; // The other option must not be a real warning.
  if (!lines(detail.sections.precautions).some(line => /운전 및 기계 ?조작 시 주의하십시오\.?$/.test(line))) return null;
  return { kind: 'activity', card: card('activity', '이 약을 먹은 뒤 “운전 및 기계조작”을 할 때 조심하라고 식약처 설명에 적혀 있어요.', '설명 전체에 “햇볕”을 조심하라는 말은 없어요.') };
}

/**
 * The check sentence states what the server verified in the full official text, so the
 * reviewer can rule out the other option. The personal lesson screen does not show it.
 */
function card(kind: TopicKind, body: string, check = ''): Card { return { title: TITLES[kind], body, takeaway: check ? `${TAKEAWAY} ${check}` : TAKEAWAY }; }

const generalAdvice = (topic: Topic) => topic.kind === 'people';

/** Every topic this product's official text can support, in teaching order. */
export function personalTopics(detail: DrugDetail): Topic[] {
  const topics = [useTopic, sideEffectTopic, interactionTopic, foodTopic, activityTopic, peopleTopic]
    .map(build => build(detail)).filter((topic): topic is Topic => topic !== null)
    // General advice ("ask first") is used only when too few facts belong to this medicine alone.
    .sort((a, b) => Number(generalAdvice(a)) - Number(generalAdvice(b)));
  const specific = topics.filter(topic => !generalAdvice(topic));
  return specific.length >= 2 ? specific : topics.slice(0, 2);
}

/** Recover the fixed choices from a server-built card. Anything else returns null. */
export function topicFrame(item: Card): TopicFrame | null {
  if (!item.takeaway.startsWith(TAKEAWAY)) return null;
  const checked = /“([^”]+)”/.exec(item.takeaway.slice(TAKEAWAY.length))?.[1];
  const knownUse = (word?: string) => USES.some(([, , meaning]) => meaning === word);
  // Choices stay short and alike; the plain explanation of a word is on the card.
  const short = (word: string) => word.startsWith('알코올') ? '술(알코올)' : word.replace(/\([^)]*\)$/, '');
  const quoted = [...item.body.matchAll(/“([^”]+)”/g)].map(match => match[1]);
  const base = (word: string) => word.replace(/\([^)]*\)$/, '');
  const ordinary = '문서의 어느 항목인지, 무슨 말이 적혀 있는지를 묻지 말고 생활 속 상황에서 묻기.';
  if (!quoted.length) return null;
  switch (item.title) {
    case TITLES.use: {
      if (!checked || !knownUse(checked) || !USES.some(([name]) => name === quoted[0])) return null;
      return { choices: [plainUse(quoted[0]), checked], mention: '쓰임', focus: `질문에 ‘허가된 쓰임’을 넣기. 병의 종류를 짐작하게 하는 말은 질문에 쓰지 않기. 집에 약이 여러 가지 있어 가족이 이 약은 무엇에 쓰는 약이냐고 묻는 상황. 허가된 쓰임에 들어 있는 것을 고르게 하기. ‘${quoted[0]}’과 그 뜻을 질문에 쓰지 않기. 다른 쪽에 효과가 없다고 단정하지 않기. ${ordinary}` };
    }
    case TITLES.interaction:
      if (quoted.length === 2) return { choices: [short(quoted[0]), short(quoted[1])], mention: '함께', focus: `이 약을 먹는 사람이 집에 있는 다른 것을 살피는 상황. 이 약과 ‘함께 먹지 말라고’ 한 것이 어느 쪽인지 묻기. 다른 쪽도 의사나 약사와 상의해야 한다는 것을 explanation과 misconception에 꼭 쓰기. ${ordinary}` };
      return null;
    case TITLES.people: {
      const careful = item.body.includes('조심해서 쓰라고');
      return { choices: careful ? ['조심해서 쓰라는 안내', '쓰지 말라는 안내'] : ['먼저 상의하라는 안내', '먹지 말라는 안내'], mention: '나이',
        focus: `나이가 많은 분이 이 약을 쓰게 된 상황. 설명서가 어떤 안내를 하는지 묻기. 질문에 ‘나이’를 넣고 ${careful ? '조심·신중' : '상의'}이라는 낱말을 쓰지 않기. 실제로 먹을지는 정하게 하지 않기. ${ordinary}` };
    }
    case TITLES.sideEffect: {
      if (!checked || !knownUse(checked)) return null;
      return { choices: [short(quoted[0]), checked], mention: '먹은 뒤', focus: `설명서가 먹은 뒤 살피라고 한 증상으로 범위를 밝히기. ${item.body.includes('멈추고') ? '멈추고 상의하라는 말은 ‘설명서는 ~하라고 해요’로 전하기.' : '의사나 약사에게 묻거나 알리라는 말을 설명서가 했다고 쓰지 않기.'} 이 약을 먹은 뒤 새로 생기지 않는지 몸을 살피는 상황. 이 약 때문에 살펴볼 증상이 어느 쪽인지 묻기. 질문에 ‘먹은 뒤’를 넣기. 다른 쪽은 이 약의 쓰임에 들어 있는 것이라고 피드백에 쓰기. ‘${base(quoted[0])}’을 질문에 쓰지 않기. ${ordinary}` };
    }
    case TITLES.food:
      if (item.body.includes('자몽')) return { choices: ['자몽', '오렌지'], mention: '설명서', focus: `질문에 ‘설명서가 이름을 들어’라고 범위를 밝히기. 이 약을 먹는 사람이 과일이나 주스를 고르는 상황. 이름을 들어 함께 먹는 것을 피하거나 권하지 않는다고 한 과일을 묻기. 질문에 ‘약’을 넣고 자몽을 쓰지 않기. 오렌지가 안전하다고 말하지 않기. ${ordinary}` };
      if (item.body.includes('음주 및')) return { choices: ['알코올이 든 약', '카페인이 든 약'], mention: '설명서', focus: `질문에 ‘설명서가’라고 범위를 밝히기. 이 약을 먹는 동안 술과 함께 피하라고 한 약이 어느 쪽인지 묻기. 질문에 ‘술’을 넣고 알코올을 쓰지 않기. 카페인이 안전하다고 말하지 않기. ${ordinary}` };
      return { choices: ['약을 먹는 기간 내내', '약을 삼키는 순간에만'], mention: '술', focus: `모임에서 술을 권하는 상황. 술을 마시지 말라는 안내가 언제 해당하는지 묻기. 질문에 ‘술’을 넣고 복용 중·기간이라는 낱말을 쓰지 않기. ${ordinary}` };
    case TITLES.activity: return { choices: ['운전할 때', '햇볕을 쬘 때'], mention: '설명서', focus: `질문에 ‘설명서가’라고 범위를 밝히기. 이 약을 먹은 뒤 바깥에 나가려는 상황. 특히 조심하라고 한 때가 언제인지 묻기. 질문에 ‘먹은 뒤’를 넣고 운전을 쓰지 않기. 햇볕이 안전하다고 말하지 않기. ${ordinary}` };
    default: return null;
  }
}
