export interface PhotoCandidate { name: string; strength: string | null }
export interface PhotoResult { rawText: string; candidates: PhotoCandidate[]; imprints?: string[]; provider: 'Google Cloud Vision' }
export class PhotoServiceError extends Error {
  constructor(public readonly code: string, message: string, public readonly status = 503, public readonly retryable = true) {
    super(message);
    this.name = 'PhotoServiceError';
  }
}
export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const fail = () => new PhotoServiceError('PHOTO_UNAVAILABLE', '사진의 글자를 읽지 못했어요. 잠시 후 다시 시도해 주세요.');

/** Candidates remain unverified. Never infer a dose schedule or identify a pill by its appearance. */
export function extractPhotoCandidates(rawText: string): PhotoCandidate[] {
  const found = new Map<string, PhotoCandidate>();
  const unit = '(?:마이크로그램|밀리그램|밀리그람|밀리리터|그램|mcg|mg|mL|μg|µg|IU|g)';
  const form = '(?:필름코팅정|구강붕해정|연질캡슐|경질캡슐|서방정|장용정|캡슐|시럽|현탁액|점안액|엘릭서|엘릭실|주사|크림|로션|과립|패취|정|액|산|환|겔)';
  const drug = new RegExp(`([가-힣a-zA-Z][가-힣a-zA-Z0-9-]{1,40}${form})(?![가-힣a-zA-Z])\\s*(\\d+(?:\\.\\d+)?\\s*${unit})?`, 'gi');
  const english = new RegExp(`\\b([A-Za-z][A-Za-z-]{2,30})\\s*(\\d+(?:\\.\\d+)?\\s*${unit})\\b`, 'gi');
  const blocked = /^(?:환자|처방|조제|복용|용법|용량|주의|보관|유효|약사|의사|병원|문의|상담|식후|식전|아침|점심|저녁|영양|검사|성명|환자명|시험|가상|필요|과정|일정)/;
  function add(name: string, strength: string | undefined) {
    if (blocked.test(name) || name.length < 3) return;
    const value = strength?.replace(/\s+/g, '').replace(/밀리그람/g, '밀리그램') ?? null;
    found.set(`${name.toLowerCase()}|${value ?? ''}`, { name, strength: value });
  }
  for (const line of rawText.normalize('NFKC').split(/\r?\n/)) {
    for (const match of line.matchAll(drug)) add(match[1], match[2]);
    for (const match of line.matchAll(english)) add(match[1], match[2]);
  }
  return [...found.values()].slice(0, 20);
}

/** Short, isolated OCR marks only. These are unverified text, never product identities. */
export function extractPhotoImprints(rawText: string): string[] {
  const marks = new Set<string>();
  for (const line of rawText.normalize('NFKC').split(/\r?\n/)) {
    const mark = line.trim();
    // Do not extract substrings of contact details, personal identifiers or dose instructions.
    if (!/^(?=.{1,8}$)[A-Za-z0-9]+(?:[ -][A-Za-z0-9]+)?$/.test(mark)) continue;
    if (/^\d{5,}$/.test(mark.replace(/[ -]/g, '')) || /^(?:\d+(?:\.\d+)?\s*)?(?:mg|mcg|ml|g|iu|tab|cap)$/i.test(mark)) continue;
    if (/^(?:TEL|FAX|LOT|EXP|NAME|DATE|AM|PM|Rx)$/i.test(mark)) continue;
    marks.add(mark);
  }
  return [...marks].slice(0, 8);
}

function validateImage(imageBase64: string, mimeType: string): void {
  if (typeof imageBase64 !== 'string' || typeof mimeType !== 'string' || !['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) throw new PhotoServiceError('PHOTO_FORMAT', 'JPG, PNG 또는 WebP 사진을 선택해 주세요.', 415, false);
  if (imageBase64.length > Math.ceil(MAX_PHOTO_BYTES / 3) * 4) throw new PhotoServiceError('PHOTO_TOO_LARGE', '사진 크기를 3MB 이하로 줄여 다시 선택해 주세요.', 413, false);
  if (!imageBase64 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(imageBase64)) throw new PhotoServiceError('PHOTO_FORMAT', '사진 파일을 다시 선택해 주세요.', 400, false);
  const bytes = Buffer.from(imageBase64, 'base64');
  const valid = mimeType === 'image/jpeg' ? bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
    : mimeType === 'image/png' ? bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
  if (!valid || bytes.toString('base64') !== imageBase64) throw new PhotoServiceError('PHOTO_FORMAT', '사진 파일의 형식을 확인하지 못했어요. JPG 또는 PNG 사진으로 다시 선택해 주세요.', 415, false);
}

export function createPhotoService(options: { apiKey?: string; fetchImpl?: typeof fetch }) {
  const fetcher = options.fetchImpl ?? fetch;
  async function recognize(input: { imageBase64: string; mimeType: string }): Promise<PhotoResult> {
    if (!object(input)) throw new PhotoServiceError('PHOTO_FORMAT', '사진을 선택해 주세요.', 400, false);
    validateImage(input.imageBase64, input.mimeType);
    if (!options.apiKey) throw new PhotoServiceError('PHOTO_NOT_CONFIGURED', '지금은 사진 읽기를 사용할 수 없어요. 약 이름으로 검색해 주세요.', 503, false);
    let data: unknown;
    try {
      const response = await fetcher('https://vision.googleapis.com/v1/images:annotate', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': options.apiKey },
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({ requests: [{ image: { content: input.imageBase64 }, features: [{ type: 'DOCUMENT_TEXT_DETECTION' }], imageContext: { languageHints: ['ko', 'en'] } }] }),
      });
      if (!response.ok) throw fail();
      data = await response.json();
    } catch { throw fail(); }
    if (!object(data) || !Array.isArray(data.responses) || !object(data.responses[0]) || data.responses[0].error) throw fail();
    const result = data.responses[0];
    const text = object(result.fullTextAnnotation) ? result.fullTextAnnotation.text : '';
    if (typeof text !== 'string' || text.length > 20_000) throw fail();
    if (!text.trim()) throw new PhotoServiceError('PHOTO_NO_TEXT', '읽을 수 있는 글자가 없어요. 약 이름이 적힌 봉투나 포장을 밝은 곳에서 다시 찍어 주세요.', 422, false);
    // Neither images nor extracted personal text are logged, cached or persisted here.
    return { rawText: text, candidates: extractPhotoCandidates(text), imprints: extractPhotoImprints(text), provider: 'Google Cloud Vision' };
  }
  return { recognize };
}
