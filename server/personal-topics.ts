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
  people: '누가 먼저 확인해야 할까요?',
  food: '함께 먹고 마시는 것을 확인해요',
  sideEffect: '먹은 뒤 어떤 증상을 살필까요?',
  activity: '어떤 활동을 조심할까요?',
};
const TAKEAWAY = '식약처 공식 설명의 일부예요. 전체 설명도 함께 확인하세요.';

const hasFinal = (word: string) => { const code = word.charCodeAt(word.length - 1) - 0xac00; return code >= 0 && code < 11172 && code % 28 !== 0; };
const ira = (word: string) => `“${word}”${hasFinal(word) ? '이라는' : '라는'} 말`;
const eun = (word: string) => `“${word}”${hasFinal(word) ? '은' : '는'}`;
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
const USES: [label: string, pattern: RegExp][] = [
  ['고콜레스테롤혈증', /고콜레스테롤혈증|고지혈증|이상지질혈증/], ['혈전', /혈전/], ['위식도 역류질환', /위식도 역류/], ['갑상선', /갑상[선샘]/],
  ['골다공증', /골다공증/], ['전립선비대증', /전립선/], ['우울증', /우울/], ['불면증', /불면/], ['천식', /천식/], ['변비', /변비/], ['설사', /설사/],
  ['당뇨병', /당뇨|혈당/], ['고혈압', /혈압/], ['소화불량', /소화|체함|위부팽만/], ['알레르기성 비염', /알레르기(?:성)?\s*비염/], ['두드러기', /두드러기/],
  ['기침', /기침/], ['콧물', /콧물/], ['두통', /두통|통증|동통|진통/], ['발열', /발열|해열/], ['근육통', /근육통/], ['관절통', /관절통|관절염/], ['기관지염', /기관지염/], ['방광염', /방광염/], ['속쓰림', /속쓰림/], ['통풍', /통풍/],
];
const USE_GROUPS: RegExp[] = [/콜레스테롤|지혈|지질|혈전/, /위식도|소화불량|속쓰림/, /변비|설사/, /당뇨/, /고혈압/, /비염|두드러기|콧물/, /두통|발열|근육통|관절통|통풍/, /기침|천식|기관지염/, /방광염|전립선/, /우울|불면/, /갑상/, /골다공/];
const groupOf = (label: string) => USE_GROUPS.findIndex(group => group.test(label));
const USE_CONTRASTS = ['고혈압', '소화불량', '당뇨병', '두통', '알레르기성 비염'];

function useTopic(detail: DrugDetail): Topic | null {
  const full = flat(detail.sections.efficacy);
  if (!full) return null;
  // "…하는 사람의 다음 증상 :" describes a constitution first; the indications follow it.
  const bare = withoutParentheses(full).replace(/^.*(?:사람|환자)의 다음 증상\s*:/, '');
  // The label must be written in the text itself, outside any parenthesised background.
  // A qualified word (급성통풍) is not shortened; 본태고혈압 and 제2형 당뇨병 keep their own wording.
  const found = USES.find(([label]) => new RegExp(`(?:^|[^가-힣])${label}(?! 경향)`).test(bare) || (label === '고혈압' && bare.includes('본태고혈압')));
  if (!found) return null;
  const [label] = found;
  const contrast = useContrast(label, full, Number(detail.itemSeq));
  if (!contrast) return null;
  return { kind: 'use', card: card('use', `식약처 공식 효능 설명에 ${ira(label)}이 적혀 있어요. ${eun(contrast)} 이 효능 설명에 적혀 있지 않아요.`) };
}
function useContrast(label: string, full: string, seed: number): string | null {
  const possible = USE_CONTRASTS.filter(other => groupOf(other) !== groupOf(label)
    && !USES.find(([name]) => name === other)![1].test(full));
  return possible.length ? possible[seed % possible.length] : null;
}

// ---------- people ----------
const PEOPLE = /^(?:임부|수유부|고령자|노인|(?:만 )?\d+(?:세|개월) (?:미만|이하)의 (?:소아|어린이|영아|유아))$/;
function person(item: string): string | null {
  const value = item.replace(/^이 약을 복용하기 전에 /, '').replace(/\s*\([^)]*(?:항|참조)[^)]*\)$/, '').replace(/^임부 (?:또는|및) .+$/, '임부').trim();
  return PEOPLE.test(value) ? value : null;
}
function peopleTopic(detail: DrugDetail): Topic | null {
  const source = detail.sectionSources?.precautions;
  let avoid = ''; let consult = ''; let wording: readonly [string, string];
  if (source === 'patient_leaflet') {
    wording = ['이 약을 복용하지 말라고', '의사 또는 약사와 상의하라고'];
    for (const line of lines(detail.sections.precautions)) {
      const stop = /^(.+?)(?:은|는) 이 약을 복용하지 마십시오/.exec(line);
      const ask = /^(.+?)(?:은|는) ?의사 또는 약사와 상의하십시오/.exec(line);
      if (stop) avoid += `, ${stop[1]}`;
      if (ask) consult += `, ${ask[1]}`;
    }
  } else if (source === 'product_permit') {
    wording = ['투여하지 말라고', '신중히 투여하라고'];
    const block = (heading: RegExp) => permitSection(detail, heading).split('\n')
      .map(line => flat(line).replace(/^(?:\d+\)|\(\d+\)|[①-⑳]|-|ㆍ|•)\s*/, '')).filter(Boolean).join(', ');
    avoid = block(/다음\s*(?:의\s*)?환자(?:에는|에게는)\s*투여하지\s*말\s*것\.?/);
    consult = block(/다음\s*(?:의\s*)?환자(?:에는|에게는)\s*신중히\s*투여할\s*것\.?/);
  } else return null;
  for (const [own, other, index] of [[consult, avoid, 1], [avoid, consult, 0]] as const) {
    if (!own || !other) continue; // The contrast is only certain when both lists exist.
    const term = items(own).map(person).find(value => value && !other.includes(value.replace(/^만 /, '')) && !(/\d/.test(value) && /\d+(?:세|개월)/.test(other)) && !(value === '임부' && other.includes('임신'))
      && !(/^(고령자|노인)$/.test(value) && /고령|노인/.test(other)));
    if (term) return { kind: 'people', card: card('people', `식약처 공식 설명은 “${term}”에 대해 ${wording[index]} 안내해요. 다른 대상도 있으니 전체 설명을 함께 확인하세요.`) };
  }
  return null;
}

// ---------- interactions (patient leaflet only) ----------
const DRUG_ITEM = /^[가-힣]{2,10}(?: (?:약물|항생제|항우울제|이뇨제|항응고제|억제제))?$/;
const QUALIFIED = /^(?:고용량|저용량|다른|일부|과량|기타|이 약|모든)/;
const PERMIT_DRUGS = ['와파린', '아스피린', '디곡신', '메토트렉세이트', '리튬', '시클로스포린', '인슐린', '이뇨제'];
const FAMILIAR = ['와파린', '항응고제', '당뇨약', '통풍약', '관절염약', '알코올', '해열진통제', '스테로이드제', '리튬', '디곡신'];
function interactionTopic(detail: DrugDetail): Topic | null {
  if (detail.sectionSources?.interactions !== 'patient_leaflet') {
    // Permit prose can also report "no effect", so only its location is taught.
    const section = flat(permitSection(detail, /\n\s*\d+\.\s*(?:약물\s*)?상호\s*작용[^\n]*/));
    const term = PERMIT_DRUGS.find(name => new RegExp(`(?:^|[^가-힣])${name}`).test(section) && !(detail.ingredientLabel ?? detail.itemName).includes(name) && !detail.itemName.includes(name));
    return term ? { kind: 'interaction', card: card('interaction', `식약처 허가 자료의 “상호작용” 항목에 ${ira(term)}이 나와요. 영향이 있다는 뜻인지, 함께 먹어도 되는지는 의사나 약사에게 확인하세요.`) } : null;
  }
  const avoid: string[] = []; const consult: string[] = [];
  for (const line of lines(detail.sections.interactions)) {
    const stop = /^(.+?)(?:와|과|을|를) ?(?:이 약을 |이 약과 )?함께 (?:이 약을 )?복용하지 마십시오/.exec(line);
    const ask = /^(.+?)(?:와|과|을|를) ?(?:함께 )?(?:복용|투여)(?:하는|한| ?시)[^,]*상의하십시오/.exec(line);
    if (stop) avoid.push(...items(stop[1])); else if (ask) consult.push(...items(ask[1]));
  }
  const usable = (list: string[], other: string[]) => list.map(item => item.replace(/^이 약을 복용하기 전에 /, ''))
    .filter(item => DRUG_ITEM.test(item) && !QUALIFIED.test(item) && !other.join(',').includes(item))
    .sort((a, b) => rank(a) - rank(b))[0];
  const rank = (item: string) => { const index = FAMILIAR.indexOf(item); return index < 0 ? 99 : index; };
  const ask = usable(consult, avoid); const stop = usable(avoid, consult);
  if (!ask && !stop) return null;
  const useAsk = ask && (!stop || rank(ask) <= rank(stop));
  return { kind: 'interaction', card: card('interaction', `식약처 공식 설명은 “${useAsk ? ask : stop}”에 대해 ${useAsk ? '의사 또는 약사와 상의하라고' : '이 약과 함께 복용하지 말라고'} 안내해요. 다른 약도 적혀 있을 수 있으니 전체 설명을 함께 확인하세요.`) };
}

// ---------- food and drink ----------
const everything = (detail: DrugDetail) => Object.values(detail.sections).map(flat).join(' ');
function foodTopic(detail: DrugDetail): Topic | null {
  if (everything(detail).includes('우유')) return null; // The comparison drink must be absent.
  for (const key of ['precautions', 'interactions'] as const) {
    if (detail.sectionSources?.[key] !== 'patient_leaflet') continue;
    if (lines(detail.sections[key]).some(line => /^(?:이 약(?:을|의)? )?복용 중(?:에|에는)?(?:는)? 음주하지 마십시오\.?$/.test(line))) {
      return { kind: 'food', card: card('food', '식약처 공식 설명은 복용 중에 “음주”를 하지 말라고 안내해요. 다른 주의사항도 있으니 전체 설명을 함께 확인하세요.') };
    }
  }
  if (detail.sectionSources?.precautions === 'product_permit') {
    // A whole sentence with its own conclusion; never part of one, and never one with a dose.
    for (const raw of (detail.sections.precautions ?? '').split(/\n+|(?<=다\.)\s+/)) {
      const sentence = flat(raw).replace(/^(?:\d+\)|\(\d+\)|[①-⑳]|-|ㆍ|•)\s*/, '');
      if (sentence.length > 130 || /\d/.test(sentence)) continue;
      if (/자몽/.test(sentence) && /(?:피해야 한다|권장하지 않는다|병용하지 않는다)\.$/.test(sentence) && !/음주|알코올/.test(sentence)
        || /^음주.*피해야 한다\.$/.test(sentence) && !/자몽/.test(sentence)) {
        return { kind: 'food', card: card('food', `식약처 허가 자료에는 이렇게 적혀 있어요. “${sentence}” 궁금한 점은 의사나 약사에게 확인하세요.`) };
      }
    }
  }
  return null;
}

// ---------- side effects ----------
const SYMPTOMS = ['어지러움', '졸음', '발진', '두드러기', '가려움', '구역', '구토', '설사', '변비', '두통', '식욕부진', '황달', '호흡곤란'];
function sideEffectTopic(detail: DrugDetail): Topic | null {
  const efficacy = flat(detail.sections.efficacy);
  if (!efficacy) return null;
  if (detail.sectionSources?.sideEffects !== 'patient_leaflet') {
    const section = flat(permitSection(detail, /\n\s*\d+\.\s*(?:약물\s*)?이상\s*반응[^\n]*/));
    const term = SYMPTOMS.find(symptom => new RegExp(`(?:^|[,:：]\\s?)${symptom}(?=[,.]|$)`).test(section) && !efficacy.includes(symptom));
    return term ? { kind: 'sideEffect', card: card('sideEffect', `식약처 허가 자료의 “이상반응” 항목에 ${ira(term)}이 나와요. 이런 증상이 있으면 의사나 약사에게 알려 확인하세요.`) } : null;
  }
  for (const line of lines(detail.sections.sideEffects)) {
    const match = /^(.+?)(?: 등)?(?:이|가) ?나타나는 경우 (?:즉시 )?복용을 (?:즉각 )?중지하고 의사 또는 약사와 상의하십시오/.exec(line);
    if (!match) continue;
    const listed = new Set(items(match[1]).flatMap(item => item.split(/·| 또는 /)).map(item => item.trim()));
    const term = SYMPTOMS.find(symptom => listed.has(symptom) && !efficacy.includes(symptom));
    if (term) return { kind: 'sideEffect', card: card('sideEffect', `식약처 공식 설명의 부작용 목록에 ${ira(term)}이 적혀 있어요. 나타나면 복용을 중지하고 의사 또는 약사와 상의하라고 안내해요.`) };
  }
  return null;
}

// ---------- activities ----------
function activityTopic(detail: DrugDetail): Topic | null {
  if (detail.sectionSources?.precautions !== 'patient_leaflet') return null;
  if (!lines(detail.sections.precautions).some(line => /운전 및 기계 ?조작 시 주의하십시오\.?$/.test(line))) return null;
  return { kind: 'activity', card: card('activity', '식약처 공식 설명은 이 약을 복용한 뒤 “운전 및 기계조작” 시 주의하라고 안내해요. 다른 주의사항도 있으니 전체 설명을 함께 확인하세요.') };
}

function card(kind: TopicKind, body: string): Card { return { title: TITLES[kind], body, takeaway: TAKEAWAY }; }

/** Every topic this product's official text can support, in teaching order. */
export function personalTopics(detail: DrugDetail): Topic[] {
  return [useTopic, interactionTopic, peopleTopic, sideEffectTopic, foodTopic, activityTopic]
    .map(build => build(detail)).filter((topic): topic is Topic => topic !== null);
}

/** Recover the fixed choices from a server-built card. Anything else returns null. */
export function topicFrame(item: Card): TopicFrame | null {
  const permitTerm = /^식약처 허가 자료의 “(?:상호작용|이상반응)” 항목에 “([^”]+)”/.exec(item.body)?.[1];
  const quoted = permitTerm ?? /“([^”]+)”/.exec(item.body)?.[1];
  if (!quoted || item.takeaway !== TAKEAWAY) return null;
  switch (item.title) {
    case TITLES.use: {
      const contrast = / “([^”]+)”[은는] 이 효능 설명에 적혀 있지 않아요\.$/.exec(item.body)?.[1];
      return contrast ? { choices: [quoted, contrast], mention: '효능', focus: '가족이 이 약의 공식 효능 설명을 읽는 상황에서 그 설명에 적혀 있는 말이 무엇인지 묻기. 질문에 ‘효능’이라는 낱말을 넣기. 어떤 병에 듣는다고 단정하거나 복용을 권하지 않기.' } : null;
    }
    case TITLES.interaction: case TITLES.people: {
      const isDrug = item.title === TITLES.interaction;
      if (isDrug && permitTerm) return { choices: ['다른 약과의 상호작용', '이 약에 들어 있는 성분'], mention: quoted,
        focus: `허가 자료에서 ‘${quoted}’이라는 말을 본 상황에서 그 말이 어떤 내용을 다루는 항목에 나오는지 묻기. 질문에 ‘${quoted}’을 그대로 적고 상호작용이라는 낱말은 쓰지 않기. 영향이 있다거나 함께 먹으면 안 된다고 단정하지 않기.` };
      const ask = item.body.includes('상의하라고'); const careful = item.body.includes('신중히 투여하라고');
      const stopText = isDrug ? '이 약과 함께 복용하지 말라는 안내' : item.body.includes('투여') ? '투여하지 말라는 안내' : '이 약을 복용하지 말라는 안내';
      const otherText = careful || (!ask && item.body.includes('투여')) ? '신중히 투여하라는 안내' : '의사나 약사와 상의하라는 안내';
      return { choices: ask || careful ? [otherText, stopText] : [stopText, otherText], mention: quoted,
        focus: `질문에 ‘${quoted}’을 그대로 적고, 설명서가 이 대상에 대해 어떤 안내를 하는지 묻기. 질문에 상의·금지·신중 같은 답을 먼저 말하지 않기. 실제로 먹을지 말지 결정하게 하지 않기.` };
    }
    case TITLES.food: if (item.body.includes('자몽')) return { choices: ['자몽 종류', '우유 종류'], mention: '복용', focus: '이 약을 복용하는 동안 먹고 마실 것을 고르는 상황에서 허가 자료가 이름을 들어 함께 먹는 것을 권하지 않거나 피하라고 한 것이 무엇인지 묻기. 질문에 ‘복용’을 넣고 자몽이라는 낱말은 쓰지 않기. 우유가 안전하다고 말하지 않기.' };
      return { choices: ['술 종류', '우유 종류'], mention: '복용', focus: '이 약을 복용하는 동안 마실 것을 고르는 상황에서 공식 설명이 하지 말라고 적은 마실 것이 무엇인지 묻기. 질문에 ‘복용’을 넣고 술·음주라는 낱말은 쓰지 않기. 우유가 안전하다고 말하지 않기.' };
    case TITLES.sideEffect: return { choices: ['먹은 뒤 살펴볼 증상', '이 약을 쓰는 이유가 되는 증상'], mention: quoted, focus: `설명서에서 ‘${quoted}’이라는 말을 본 상황에서 그 말이 이 약에 대해 무엇을 가리키는지 묻기. 질문에 ‘${quoted}’을 그대로 적고 부작용이라는 낱말은 쓰지 않기.` };
    case TITLES.activity: return { choices: ['운전이나 기계 조작', '책 읽기나 글쓰기'], mention: '복용', focus: '이 약을 복용한 날 할 일을 살피는 상황에서 공식 설명이 주의하라고 적은 활동이 무엇인지 묻기. 질문에 ‘복용’을 넣고 운전·기계를 먼저 말하지 않기. 다른 활동이 안전하다고 말하지 않기.' };
    default: return null;
  }
}
