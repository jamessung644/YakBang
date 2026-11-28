/** MFDS product identity and patient information. No inferred medical facts. */
export interface DrugCandidate {
  itemSeq: string;
  itemName: string;
  manufacturer: string | null;
  ingredientLabel: string | null;
  ingredientEng: string[];
  productType: string | null;
  sourceUrl: string;
}
export interface DrugDetail extends DrugCandidate {
  sections: {
    efficacy: string | null;
    usage: string | null;
    warnings: string | null;
    precautions: string | null;
    interactions: string | null;
    sideEffects: string | null;
    storage: string | null;
  };
  detailStatus: 'available' | 'not_listed' | 'unavailable';
  sectionSources?: Partial<Record<keyof DrugDetail['sections'], 'patient_leaflet' | 'product_permit'>>;
  source: '식품의약품안전처';
  retrievedAt: string;
}
export class MedicineServiceError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 503, public readonly retryable = true) {
    super(message);
    this.name = 'MedicineServiceError';
  }
}
interface MedicineServiceOptions { apiKey?: string; fetchImpl?: typeof fetch }
type Row = Record<string, unknown>;
const record = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
const string = (value: unknown): string => typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
const PERMIT = 'https://apis.data.go.kr/1471000/DrugPrdtPrmsnInfoService07/';
const EASY = 'https://apis.data.go.kr/1471000/DrbEasyDrugInfoService/getDrbEasyDrugList';
const unavailable = () => new MedicineServiceError('MEDICINE_UNAVAILABLE', '공식 약 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');

/** Plain text only: the UI must render this as text, never as HTML. */
export function officialText(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  if (value.length > 150_000) throw unavailable();
  return value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
    .replace(/<(?:SECTION|ARTICLE)\b[^>]*title="([^"]*)"[^>]*>/gi, '\n$1\n')
    .replace(/<\/?(?:p|div|br|li|paragraph|section|article)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:nbsp|amp|lt|gt|quot|apos);/g, entity => ({ '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" })[entity]!)
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*\n/g, '\n\n').trim() || null;
}

/** Only complete Latin ingredient lists from official ingredient fields may enter interaction lookup. */
export function officialEnglishIngredients(value: unknown): string[] {
  const raw = string(value);
  if (!raw) return [];
  const parsed = raw.split(/[/;,|]/).map(part => {
    const text = part.trim().toLowerCase().replace(/\s+/g, ' ');
    // Mixed-language labels can hide an unresolved combination component.
    // Display them as supplied, but do not extract one Latin fragment as the whole identity.
    if (!/^[a-z][a-z -]*$/.test(text)) return null;
    // Salts and esters can have distinct catalog entries. Preserve the official
    // full name; any reviewed alias belongs in catalog resolution, after exact lookup.
    return text;
  });
  return parsed.some(value => !value) ? [] : [...new Set(parsed as string[])].sort();
}

function candidate(row: Row): DrugCandidate | null {
  const itemSeq = string(row.ITEM_SEQ);
  const itemName = string(row.ITEM_NAME);
  if (!/^\d{6,12}$/.test(itemSeq) || !itemName) return null;
  const ingredientLabel = officialText(row.MAIN_ITEM_INGR || row.ITEM_INGR_NAME)?.replace(/\[[A-Z]\d+\]/g, '').trim() || null;
  return {
    itemSeq, itemName, manufacturer: string(row.ENTP_NAME) || null, ingredientLabel,
    ingredientEng: officialEnglishIngredients(row.MAIN_INGR_ENG || row.ITEM_INGR_NAME),
    productType: string(row.ETC_OTC_CODE || row.PRDUCT_TYPE).replace(/^\s*\[[^\]]*\]\s*/, '') || null,
    sourceUrl: `https://nedrug.mfds.go.kr/pbp/CCBBB01/getItemDetail?itemSeq=${itemSeq}`,
  };
}

export function createMedicineService(options: MedicineServiceOptions) {
  const fetcher = options.fetchImpl ?? fetch;
  async function rows(endpoint: string, query: Record<string, string>, deadline = Date.now() + 20_000): Promise<Row[]> {
    if (!options.apiKey) throw new MedicineServiceError('MEDICINE_NOT_CONFIGURED', '지금은 공식 약 정보를 조회할 수 없어요.', 503, false);
    const all: Row[] = [];
    for (let page = 1; page <= 3; page++) {
      if (Date.now() >= deadline) throw unavailable();
      const params = new URLSearchParams({ serviceKey: options.apiKey, type: 'json', numOfRows: '100', pageNo: String(page), ...query });
      let data: unknown;
      try {
        const response = await fetcher(`${endpoint}?${params}`, { signal: AbortSignal.timeout(Math.max(1, Math.min(8_000, deadline - Date.now()))) });
        if (!response.ok) throw unavailable();
        data = await response.json();
      } catch { throw unavailable(); }
      const envelope = record(data) && record(data.response) ? data.response : data;
      if (!record(envelope) || !record(envelope.body)) throw unavailable();
      if (record(envelope.header) && envelope.header.resultCode !== undefined && !['00', '0', '0000', 'NORMAL_SERVICE'].includes(String(envelope.header.resultCode))) throw unavailable();
      const body = envelope.body;
      const raw = record(body.items) && 'item' in body.items ? body.items.item : body.items;
      const batch = raw === undefined || raw === null || raw === '' ? [] : Array.isArray(raw) ? raw : [raw];
      if (!batch.every(record)) throw unavailable();
      all.push(...batch);
      const total = Number(body.totalCount);
      if (!Number.isInteger(total) || total < 0 || total < all.length) throw unavailable();
      if (total > 300) throw new MedicineServiceError('MEDICINE_QUERY_TOO_BROAD', '약 이름을 조금 더 길게 입력해 주세요. 함량이 보이면 함께 입력해 주세요.', 422, false);
      if (all.length === total) return all;
      if (!batch.length) throw unavailable();
    }
    throw unavailable();
  }

  async function search(query: string): Promise<DrugCandidate[]> {
    if (typeof query !== 'string') throw new MedicineServiceError('INVALID_QUERY', '약 이름을 입력해 주세요.', 400, false);
    const value = query.normalize('NFKC').trim().replace(/\s+/g, ' ');
    if (value.length < 2 || value.length > 100 || /[\u0000-\u001f]/.test(value)) throw new MedicineServiceError('INVALID_QUERY', '약 이름을 2자 이상, 100자 이내로 입력해 주세요.', 400, false);
    // MFDS stores Korean strength units. Preserve the dose; do not broaden to another strength.
    const normalized = value.replace(/(\d+(?:\.\d+)?)\s*mg\b/gi, '$1밀리그램').replace(/(\d+(?:\.\d+)?)\s*(?:mcg|μg|µg)\b/gi, '$1마이크로그램').replace(/\s+/g, '');
    const queries = [...new Set([normalized, normalized.replace(/밀리그램/g, '밀리그람'), normalized.replace(/밀리그람/g, '밀리그램')])];
    let result: Row[] = [];
    const deadline = Date.now() + 20_000;
    for (const item_name of queries) {
      result = await rows(`${PERMIT}getDrugPrdtPrmsnInq07`, { item_name }, deadline);
      if (result.length) break;
    }
    const unique = new Map<string, DrugCandidate>();
    for (const row of result) {
      const item = candidate(row);
      if (!item) throw unavailable();
      const previous = unique.get(item.itemSeq);
      if (previous && JSON.stringify(previous) !== JSON.stringify(item)) throw unavailable();
      unique.set(item.itemSeq, item);
    }
    return [...unique.values()];
  }

  async function detail(itemSeq: string): Promise<DrugDetail> {
    if (typeof itemSeq !== 'string' || !/^\d{6,12}$/.test(itemSeq)) throw new MedicineServiceError('INVALID_PRODUCT', '확인할 약을 검색 결과에서 다시 골라 주세요.', 400, false);
    const deadline = Date.now() + 20_000;
    // The list operation does not reliably filter item_seq. Use the detail operation
    // and independently require the returned stable identity to match.
    const permitRows = await rows(`${PERMIT}getDrugPrdtPrmsnDtlInq06`, { item_seq: itemSeq }, deadline);
    const exact = permitRows.filter(row => string(row.ITEM_SEQ) === itemSeq);
    if (!exact.length) throw new MedicineServiceError('MEDICINE_NOT_FOUND', '선택한 약의 공식 정보를 찾지 못했어요. 제품명을 다시 확인해 주세요.', 404, false);
    if (exact.length !== 1) throw unavailable();
    const permit = exact[0];
    const identity = candidate(permit);
    if (!identity) throw unavailable();
    let easy: Row | null = null;
    let detailStatus: DrugDetail['detailStatus'] = 'not_listed';
    try {
      const result = await rows(EASY, { itemSeq }, deadline);
      const matches = result.filter(row => string(row.itemSeq) === itemSeq);
      if (matches.length > 1 || (result.length > 0 && matches.length !== result.length)) throw unavailable();
      easy = matches[0] ?? null;
      if (easy && string(easy.itemName).normalize('NFKC').replace(/\s+/g, '') !== identity.itemName.normalize('NFKC').replace(/\s+/g, '')) throw unavailable();
      detailStatus = easy ? 'available' : 'not_listed';
    } catch { easy = null; detailStatus = 'unavailable'; }
    const sections = {
      efficacy: officialText(easy?.efcyQesitm) ?? officialText(permit.EE_DOC_DATA),
      usage: officialText(easy?.useMethodQesitm) ?? officialText(permit.UD_DOC_DATA),
      warnings: officialText(easy?.atpnWarnQesitm),
      precautions: officialText(easy?.atpnQesitm) ?? officialText(permit.NB_DOC_DATA),
      interactions: officialText(easy?.intrcQesitm),
      sideEffects: officialText(easy?.seQesitm),
      storage: officialText(easy?.depositMethodQesitm) ?? officialText(permit.STORAGE_METHOD),
    };
    const leafletFields = { efficacy: 'efcyQesitm', usage: 'useMethodQesitm', warnings: 'atpnWarnQesitm', precautions: 'atpnQesitm', interactions: 'intrcQesitm', sideEffects: 'seQesitm', storage: 'depositMethodQesitm' } as const;
    const sectionSources: NonNullable<DrugDetail['sectionSources']> = {};
    for (const key of Object.keys(sections) as (keyof typeof sections)[]) {
      if (sections[key]) sectionSources[key] = officialText(easy?.[leafletFields[key]]) ? 'patient_leaflet' : 'product_permit';
    }
    if (detailStatus === 'not_listed' && Object.values(sections).some(Boolean)) detailStatus = 'available';
    return { ...identity, sections, sectionSources, detailStatus, source: '식품의약품안전처', retrievedAt: new Date().toISOString() };
  }
  return { search, detail };
}
