/** Read-only access to the original PilloSuffer catalog. A verified user token is supplied by the API layer. */
export interface FoodMatch {
  id: string;
  kind: 'food' | 'supplement';
  name: string;
  manufacturer: string | null;
  category: string | null;
  mainIngredient: string | null;
  servingSize: string | null;
  source: string | null;
}

export interface IngredientMatch { name: string; source: string | null }
export interface InteractionEvidence {
  id: string;
  ingredient: string;
  description: string;
  source: string | null;
  sourceUrl: string | null;
  foodMatched: boolean;
  sourceReference?: string | null;
}
export interface FoodDetail extends FoodMatch {
  referenceDate: string | null;
  nutrients: Array<{ name: string; amount: number; unit: string }>;
  missingNutrients: string[];
}
export interface CatalogSearchResult<T> { items: T[]; truncated: boolean }
export interface InteractionResult extends CatalogSearchResult<InteractionEvidence> {
  ingredient: string; foodQuery: string;
  status?: 'matched' | 'food_not_found' | 'ingredient_not_found';
  matchedIngredient?: string | null;
  mappingSource?: string | null;
}

export class CatalogError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
    this.name = 'CatalogError';
  }
}

type Row = Record<string, unknown>;
const FOOD_COLUMNS = 'food_code,food_name,manufacturer,main_category,mid_category,sub_category,source_name,serving_size';
const SUPPLEMENT_COLUMNS = 'id,product_name,manufacturer,main_category,main_ingredient,sub_category,type_name,source,serving_size';
const INTERACTION_COLUMNS = 'id,drug_name,interaction_description,source,source_reference';
const MAX_RESULTS = 20;
const NUTRIENTS = [
  ['energy_kcal', '열량', 'kcal'], ['carbs_g', '탄수화물', 'g'], ['sugar_g', '당류', 'g'],
  ['calcium_mg', '칼슘', 'mg'], ['iron_mg', '철', 'mg'], ['magnesium_mg', '마그네슘', 'mg'],
  ['zinc_mg', '아연', 'mg'], ['potassium_mg', '칼륨', 'mg'], ['sodium_mg', '나트륨', 'mg'],
  ['phosphorus_mg', '인', 'mg'], ['vitamin_k_ug', '비타민 K', 'μg'], ['vitamin_c_mg', '비타민 C', 'mg'],
  ['vitamin_d_ug', '비타민 D', 'μg'], ['vitamin_e_mg', '비타민 E', 'mg'], ['fiber_g', '식이섬유', 'g'],
  ['fat_g', '지방', 'g'], ['protein_g', '단백질', 'g'],
] as const;

// Lookup conveniences copied from the previous app's ingredient dictionary. These
// are exact ingredient names only, never product-name or composition inference.
const INGREDIENT_ALIASES: Record<string, string[]> = {
  '아세트아미노펜': ['acetaminophen', 'paracetamol'], '아스피린': ['aspirin', 'acetylsalicylic acid'],
  '이부프로펜': ['ibuprofen'], '나프록센': ['naproxen'], '디클로페낙': ['diclofenac'],
  '트라마돌': ['tramadol'], '암로디핀': ['amlodipine'], '로사르탄': ['losartan'],
  '발사르탄': ['valsartan'], '텔미사르탄': ['telmisartan'], '니페디핀': ['nifedipine'],
  '아토르바스타틴': ['atorvastatin'], '심바스타틴': ['simvastatin'], '로수바스타틴': ['rosuvastatin'],
  '메트포르민': ['metformin'], '와파린': ['warfarin'], '클로피도그렐': ['clopidogrel'],
  '디곡신': ['digoxin'], '오메프라졸': ['omeprazole'], '에소메프라졸': ['esomeprazole'],
  '라베프라졸': ['rabeprazole'], '파모티딘': ['famotidine'], '레보티록신': ['levothyroxine'],
  '시프로플록사신': ['ciprofloxacin'], '독시사이클린': ['doxycycline'], '카페인': ['caffeine'],
};

// Direct food names/synonyms only. No spinach -> vitamin K or banana -> potassium inference.
const FOOD_ALIASES: Record<string, string[]> = {
  '물': ['water'], '자몽': ['grapefruit'], '자몽주스': ['grapefruit'], '자몽 주스': ['grapefruit'],
  'grapefruit juice': ['grapefruit'], '우유': ['milk', 'dairy'], '유제품': ['dairy', 'milk'],
  'milk': ['dairy'], '알코올': ['alcohol', 'ethanol'], '술': ['alcohol', 'ethanol'],
  '녹차': ['green tea'], '커피': ['coffee'], '카페인': ['caffeine'], '칼슘': ['calcium'],
  '철분': ['iron'], '철분제': ['iron'], '비타민k': ['vitamin k'], '비타민 k': ['vitamin k'],
  '비타민c': ['vitamin c'], '비타민 c': ['vitamin c'], '마그네슘': ['magnesium'],
  '홍삼': ['red ginseng'], '인삼': ['ginseng'], '생강': ['ginger'], '마늘': ['garlic'],
  '은행': ['ginkgo'], '카모마일': ['chamomile'], '세인트존스워트': ["st. john's wort", "st john's wort"],
  '오렌지': ['orange'], '사과': ['apple', 'apples'], '사과주스': ['apple juice'],
  '치즈': ['cheese'], '요거트': ['yogurt', 'yoghurt'], '두유': ['soy milk', 'soymilk'],
  '시금치': ['spinach'], '브로콜리': ['broccoli'], '양배추': ['cabbage'], '케일': ['kale'],
  '바나나': ['banana', 'bananas'], '아보카도': ['avocado', 'avocados'], '초콜릿': ['chocolate'],
  '맥주': ['beer', 'alcohol', 'ethanol'], '소주': ['soju', 'alcohol', 'ethanol'],
  '와인': ['wine', 'alcohol', 'ethanol'], '막걸리': ['alcohol', 'ethanol'],
  'beer': ['alcohol', 'ethanol'], 'wine': ['alcohol', 'ethanol'], 'soju': ['alcohol', 'ethanol'],
};

// Exact entries always win. These explicit identity links are not a general
// salt/ester stripping rule; all other unresolved names remain unresolved.
const DRUGBANK_LINKS: Record<string, { name: string; source: string }> = {
  paracetamol: { name: 'Acetaminophen', source: 'https://docs.drugbank.com/discovery/v1/' },
  'amlodipine besylate': { name: 'Amlodipine', source: 'https://go.drugbank.com/salts/DBSALT001054' },
  'amlodipine besilate': { name: 'Amlodipine', source: 'https://go.drugbank.com/salts/DBSALT001054' },
  'dextromethorphan hydrobromide': { name: 'Dextromethorphan', source: 'https://go.drugbank.com/salts/DBSALT000376' },
};

const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null;
const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
const invalidData = () => new CatalogError(502, 'CATALOG_INVALID_RESPONSE', '자료 응답을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.');

function queryText(value: string, allowEmpty = false): string {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new CatalogError(400, 'INVALID_QUERY', '검색어를 다시 입력해 주세요.');
  }
  const cleaned = value.normalize('NFKC').trim().replace(/\s+/g, ' ');
  // PostgREST pattern and grammar characters cannot come from user input.
  if ((!cleaned && !allowEmpty) || cleaned.length > 80 || (cleaned && !/^[\p{L}\p{M}\p{N} .,'’()+/\-]+$/u.test(cleaned))) {
    throw new CatalogError(400, 'INVALID_QUERY', '검색어는 80자 이내의 이름으로 입력해 주세요. 특수 검색 기호는 사용할 수 없어요.');
  }
  return cleaned;
}

function identifier(value: unknown): string | null {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
  return text(value);
}

function toFood(row: Row, kind: FoodMatch['kind']): FoodMatch {
  const id = identifier(kind === 'food' ? row.food_code : row.id);
  const name = text(kind === 'food' ? row.food_name : row.product_name);
  if (!id || !name) throw invalidData();
  return {
    id, kind, name, manufacturer: text(row.manufacturer),
    category: kind === 'food' ? text(row.sub_category) ?? text(row.mid_category) ?? text(row.main_category)
      : text(row.type_name) ?? text(row.sub_category) ?? text(row.main_category),
    mainIngredient: kind === 'supplement' ? text(row.main_ingredient) : null,
    servingSize: text(row.serving_size), source: text(kind === 'food' ? row.source_name : row.source),
  };
}

function safeSourceUrl(value: unknown): string | null {
  const source = text(value);
  if (!source) return null;
  try {
    const url = new URL(source);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function matchesFood(description: string, query: string): boolean {
  const name = normalize(query);
  if (!name) return false;
  const body = normalize(description);
  return [name, ...(FOOD_ALIASES[name] ?? [])].some(alias => {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Milk thistle and plant milks do not establish evidence about dairy milk.
    const searchable = alias === 'milk' ? body.replace(/\b(?:milk thistle|(?:soy|almond|oat|coconut|rice|hemp|cashew)[ -]?milk)\b/g, '') : body;
    const boundary = '(?![\\p{L}\\p{N}])';
    const ending = /[가-힣]$/.test(alias) ? `(?:${boundary}|(?:은|는|이|가|을|를|과|와|도|만|의|에|에서|으로|로)${boundary})` : boundary;
    return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}${ending}`, 'u').test(searchable);
  });
}

function nutrientAmount(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^[+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()))) return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

export function createCatalogService(options: { supabaseUrl: string; anonKey: string; fetchImpl?: typeof fetch }) {
  const fetchImpl = options.fetchImpl ?? fetch;
  let origin = '';
  try {
    const url = new URL(options.supabaseUrl);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash && /^\/?$/.test(url.pathname)) origin = url.origin;
  } catch { /* Report configuration failure only when the feature is used. */ }

  async function rows(table: 'processed_foods' | 'supplements' | 'drug_food_interactions', params: Record<string, string>, token: string, deadline = Date.now() + 14_000): Promise<Row[]> {
    if (!origin || !options.anonKey?.trim()) throw new CatalogError(503, 'CATALOG_NOT_CONFIGURED', '검색 연결이 아직 준비되지 않았어요.');
    if (typeof token !== 'string' || !token.trim() || /\s|[\u0000-\u001f\u007f]/.test(token)) {
      throw new CatalogError(401, 'AUTH_REQUIRED', 'Google 계정으로 로그인한 뒤 이용해 주세요.');
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new CatalogError(503, 'CATALOG_UNAVAILABLE', '자료 조회가 지연되고 있어요. 잠시 후 다시 시도해 주세요.');
    const url = new URL(`${origin}/rest/v1/${table}`);
    url.search = new URLSearchParams(params).toString();
    let response: Response;
    try {
      response = await fetchImpl(url, { method: 'GET', headers: { apikey: options.anonKey, Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(Math.min(10_000, remaining)), cache: 'no-store' });
    } catch {
      throw new CatalogError(503, 'CATALOG_UNAVAILABLE', '자료에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
    }
    if (response.status === 401) throw new CatalogError(401, 'AUTH_REQUIRED', '로그인 시간이 만료되었어요. 다시 로그인해 주세요.');
    if (response.status === 403) throw new CatalogError(403, 'CATALOG_FORBIDDEN', '현재 계정으로 자료를 읽을 수 없어요.');
    if (!response.ok) throw new CatalogError(503, 'CATALOG_UNAVAILABLE', '자료를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
    let data: unknown;
    try { data = await response.json(); } catch { throw invalidData(); }
    if (!Array.isArray(data) || !data.every(isRow)) throw invalidData();
    return data;
  }

  async function searchFoods(query: string, token: string): Promise<CatalogSearchResult<FoodMatch>> {
    const name = queryText(query);
    const deadline = Date.now() + 14_000;
    const pattern = `ilike.*${name}*`;
    const result = await Promise.all([
      rows('processed_foods', { select: FOOD_COLUMNS, food_name: pattern, order: 'food_name.asc,food_code.asc', limit: String(MAX_RESULTS + 1) }, token, deadline),
      rows('supplements', { select: SUPPLEMENT_COLUMNS, product_name: pattern, order: 'product_name.asc,id.asc', limit: String(MAX_RESULTS + 1) }, token, deadline),
      rows('supplements', { select: SUPPLEMENT_COLUMNS, main_ingredient: pattern, order: 'product_name.asc,id.asc', limit: String(MAX_RESULTS + 1) }, token, deadline),
    ]);
    const unique = new Map<string, FoodMatch>();
    result.forEach((group, index) => group.forEach(row => {
      const item = toFood(row, index === 0 ? 'food' : 'supplement');
      unique.set(`${item.kind}:${item.id}`, item);
    }));
    const items = [...unique.values()].sort((a, b) => a.name.localeCompare(b.name, 'ko') || a.id.localeCompare(b.id));
    return { items: items.slice(0, MAX_RESULTS), truncated: items.length > MAX_RESULTS || result.some(group => group.length > MAX_RESULTS) };
  }

  async function searchIngredients(query: string, token: string): Promise<CatalogSearchResult<IngredientMatch>> {
    const name = queryText(query);
    const aliases = INGREDIENT_ALIASES[normalize(name)];
    const deadline = Date.now() + 14_000;
    const result = await Promise.all((aliases ?? [name]).map(term => rows('drug_food_interactions', {
      select: 'drug_name,source', drug_name: aliases ? `ilike.${term}` : `ilike.*${term}*`, order: 'drug_name.asc,id.asc', limit: '201',
    }, token, deadline)));
    const unique = new Map<string, IngredientMatch>();
    for (const group of result) for (const row of group) {
      const ingredient = text(row.drug_name);
      if (!ingredient) throw invalidData();
      const key = normalize(ingredient);
      if (aliases && !aliases.includes(key)) throw invalidData();
      const previous = unique.get(key);
      if (!previous || !previous.source) unique.set(key, { name: ingredient, source: text(row.source) });
    }
    const items = [...unique.values()].sort((a, b) => a.name.localeCompare(b.name));
    return { items: items.slice(0, MAX_RESULTS), truncated: items.length > MAX_RESULTS || result.some(group => group.length >= 201) };
  }

  async function getInteractions(ingredientEnglish: string, foodQuery: string, token: string): Promise<InteractionResult> {
    const ingredient = queryText(ingredientEnglish);
    const food = queryText(foodQuery, true);
    const deadline = Date.now() + 14_000;
    const unique = new Map<string, InteractionEvidence>();
    const pageSize = 100;
    const maxRows = 500;
    let truncated = false;
    let matchedIngredient: string | null = null;
    let mappingSource: string | null = null;
    const link = DRUGBANK_LINKS[normalize(ingredient)];
    for (const lookup of [ingredient, ...(link ? [link.name] : [])]) {
      for (let offset = 0; offset < maxRows; offset += pageSize) {
      const page = await rows('drug_food_interactions', { select: INTERACTION_COLUMNS, drug_name: `ilike.${lookup}`, order: 'id.asc', offset: String(offset), limit: String(pageSize) }, token, deadline);
      for (const row of page) {
        const id = identifier(row.id);
        const name = text(row.drug_name);
        const description = text(row.interaction_description);
        if (!id || !name || normalize(name) !== normalize(lookup) || !description) throw invalidData();
        matchedIngredient = name;
        mappingSource = lookup === ingredient ? null : link?.source ?? null;
        const foodMatched = matchesFood(description, food);
        if (!food || foodMatched) unique.set(id, { id, ingredient: name, description, source: text(row.source), sourceUrl: safeSourceUrl(row.source_reference), sourceReference: text(row.source_reference), foodMatched });
      }
      if (page.length < pageSize) break;
      if (offset + pageSize >= maxRows) truncated = true;
      }
      // A known exact ingredient with no matching food must not fall through to
      // another form's evidence.
      if (matchedIngredient) break;
    }
    return { ingredient, foodQuery: food, items: [...unique.values()], truncated, matchedIngredient, mappingSource,
      status: !matchedIngredient ? 'ingredient_not_found' : unique.size ? 'matched' : 'food_not_found' };
  }

  async function getFoodDetail(id: string, kind: FoodMatch['kind'], token: string): Promise<FoodDetail | null> {
    if (typeof id !== 'string' || !['food', 'supplement'].includes(kind) || (kind === 'food' ? !/^[A-Za-z0-9._-]{1,100}$/.test(id) : !/^[1-9]\d{0,17}$/.test(id))) {
      throw new CatalogError(400, 'INVALID_SELECTION', '검색 목록에서 제품을 다시 선택해 주세요.');
    }
    const data = await rows(kind === 'food' ? 'processed_foods' : 'supplements', {
      select: kind === 'food' ? `${FOOD_COLUMNS},data_reference_date,${NUTRIENTS.map(([column]) => column).join(',')}` : SUPPLEMENT_COLUMNS,
      [kind === 'food' ? 'food_code' : 'id']: `eq.${id}`, limit: '2',
    }, token);
    if (!data.length) return null;
    if (data.length !== 1) throw invalidData();
    const item = toFood(data[0], kind);
    if (item.id !== id) throw invalidData();
    const nutrients: FoodDetail['nutrients'] = [];
    const missingNutrients: string[] = [];
    for (const [column, name, unit] of NUTRIENTS) {
      const amount = kind === 'food' ? nutrientAmount(data[0][column]) : null;
      if (amount === null) missingNutrients.push(name);
      else nutrients.push({ name, amount, unit });
    }
    return { ...item, referenceDate: kind === 'food' ? text(data[0].data_reference_date) : null, nutrients, missingNutrients };
  }

  return { searchFoods, searchIngredients, getInteractions, getFoodDetail };
}
