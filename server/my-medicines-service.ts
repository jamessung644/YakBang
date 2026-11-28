import type { DrugDetail } from './medicine-service';
import { parseMedicationPlan, MedicationPlanError, type MedicationPlan } from '../src/lib/medication-plan';

export interface MyMedicine {
  itemSeq: string;
  itemName: string;
  manufacturer: string | null;
  ingredientLabel: string | null;
  createdAt: string;
  learnedAt: string | null;
  plan: MedicationPlan | null;
}

export class MyMedicinesError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
    this.name = 'MyMedicinesError';
  }
}

type Row = Record<string, unknown>;
const COLUMNS = 'user_id,item_seq,item_name,manufacturer,ingredient_label,created_at,learned_at,medication_plan';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRODUCT = /^\d{6,12}$/;
const unavailable = () => new MyMedicinesError(503, 'MY_MEDICINES_UNAVAILABLE', '내 약 목록에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
const invalidResponse = () => new MyMedicinesError(502, 'MY_MEDICINES_INVALID_RESPONSE', '내 약 목록의 응답을 확인하지 못했어요. 다시 불러와 주세요.');
const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);

function userId(value: string): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new MyMedicinesError(401, 'AUTH_REQUIRED', 'Google 계정으로 다시 로그인해 주세요.');
  return value.toLowerCase();
}
function itemSeq(value: string): string {
  if (typeof value !== 'string' || !PRODUCT.test(value)) throw new MyMedicinesError(400, 'INVALID_MEDICINE', '검색 목록에서 내 약을 다시 선택해 주세요.');
  return value;
}
function nullableText(value: unknown, maximum: number): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length > maximum) throw invalidResponse();
  return value.trim() || null;
}
function timestamp(value: unknown): string {
  if (typeof value !== 'string' || value.length > 64 || !/^\d{4}-\d{2}-\d{2}T/.test(value) || !Number.isFinite(Date.parse(value))) throw invalidResponse();
  return value;
}
function savedMedicine(row: Row, owner: string, expectedItem?: string): MyMedicine {
  if (row.user_id !== owner || typeof row.item_seq !== 'string' || !PRODUCT.test(row.item_seq) || (expectedItem && row.item_seq !== expectedItem)
    || typeof row.item_name !== 'string' || !row.item_name.trim() || row.item_name.length > 1000) throw invalidResponse();
  let plan: MedicationPlan | null = null;
  try { if (row.medication_plan != null) plan = parseMedicationPlan(row.medication_plan); } catch { throw invalidResponse(); }
  return {
    itemSeq: row.item_seq, itemName: row.item_name.trim(),
    manufacturer: nullableText(row.manufacturer, 500), ingredientLabel: nullableText(row.ingredient_label, 4000),
    createdAt: timestamp(row.created_at), learnedAt: row.learned_at === null ? null : timestamp(row.learned_at),
    plan,
  };
}

/** All methods use the caller's verified JWT and the table's owner RLS; no service-role key. */
export function createMyMedicinesService(options: { supabaseUrl: string; anonKey: string; fetchImpl?: typeof fetch }) {
  const fetchImpl = options.fetchImpl ?? fetch;
  let origin = '';
  try {
    const url = new URL(options.supabaseUrl);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash && /^\/?$/.test(url.pathname)) origin = url.origin;
  } catch { /* Feature returns a safe configuration error when used. */ }

  async function request(method: 'GET' | 'POST' | 'DELETE' | 'PATCH', params: Record<string, string>, token: string, body?: Row, deadline = Date.now() + 15_000): Promise<Row[]> {
    if (!origin || !options.anonKey?.trim()) throw new MyMedicinesError(503, 'MY_MEDICINES_NOT_CONFIGURED', '내 약 저장 연결이 아직 준비되지 않았어요.');
    if (typeof token !== 'string' || !token || /\s|[\u0000-\u001f\u007f]/.test(token)) throw new MyMedicinesError(401, 'AUTH_REQUIRED', 'Google 계정으로 로그인한 뒤 이용해 주세요.');
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw unavailable();
    const url = new URL(`${origin}/rest/v1/yakbang_user_medicines`);
    url.search = new URLSearchParams(params).toString();
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method, cache: 'no-store', signal: AbortSignal.timeout(Math.min(10_000, remaining)),
        headers: {
          apikey: options.anonKey, Authorization: `Bearer ${token}`, Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(method !== 'GET' ? { Prefer: method === 'POST' ? 'return=representation,resolution=ignore-duplicates' : 'return=representation' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch { throw unavailable(); }
    if (response.status === 401) throw new MyMedicinesError(401, 'AUTH_REQUIRED', '로그인 시간이 지났어요. 다시 로그인해 주세요.');
    if (response.status === 403) throw new MyMedicinesError(403, 'MY_MEDICINES_FORBIDDEN', '이 계정의 약 목록을 변경하거나 읽을 수 없어요.');
    if (response.status === 404) throw new MyMedicinesError(503, 'MY_MEDICINES_NOT_CONFIGURED', '내 약 저장 공간을 준비하고 있어요. 잠시 후 다시 시도해 주세요.');
    if (!response.ok) throw unavailable();
    let data: unknown;
    try { data = await response.json(); } catch { throw invalidResponse(); }
    if (!Array.isArray(data) || !data.every(isRow)) throw invalidResponse();
    return data;
  }

  async function list(ownerId: string, token: string): Promise<MyMedicine[]> {
    const owner = userId(ownerId);
    const result: MyMedicine[] = [];
    const seen = new Set<string>();
    const deadline = Date.now() + 15_000;
    for (let offset = 0; offset <= 1000; offset += 100) {
      const rows = await request('GET', { select: COLUMNS, user_id: `eq.${owner}`, order: 'created_at.desc,item_seq.asc', limit: '100', offset: String(offset) }, token, undefined, deadline);
      for (const row of rows) {
        const item = savedMedicine(row, owner);
        if (seen.has(item.itemSeq)) throw invalidResponse();
        seen.add(item.itemSeq); result.push(item);
      }
      if (result.length > 1000) throw new MyMedicinesError(422, 'MY_MEDICINES_TOO_MANY', '등록된 약이 많아 목록 전체를 불러오지 못했어요.');
      if (rows.length < 100) return result;
    }
    throw invalidResponse();
  }

  async function get(ownerId: string, product: string, token: string): Promise<MyMedicine | null> {
    const owner = userId(ownerId), productId = itemSeq(product);
    const rows = await request('GET', { select: COLUMNS, user_id: `eq.${owner}`, item_seq: `eq.${productId}`, limit: '2' }, token);
    if (!rows.length) return null;
    if (rows.length !== 1) throw invalidResponse();
    return savedMedicine(rows[0], owner, productId);
  }

  async function add(ownerId: string, detail: DrugDetail, token: string): Promise<MyMedicine> {
    const owner = userId(ownerId);
    if (!detail || detail.source !== '식품의약품안전처' || typeof detail.itemName !== 'string' || !detail.itemName.trim() || detail.itemName.length > 1000) {
      throw new MyMedicinesError(400, 'INVALID_MEDICINE', '공식 정보가 확인된 약을 선택해 주세요.');
    }
    const productId = itemSeq(detail.itemSeq);
    // The API must re-fetch detail from MFDS. Never pass a browser-submitted detail
    // object here. Persist only display metadata, not photos or medical sections.
    const body = {
      user_id: owner, item_seq: productId, item_name: detail.itemName.trim(),
      manufacturer: nullableText(detail.manufacturer, 500), ingredient_label: nullableText(detail.ingredientLabel, 4000),
    };
    const rows = await request('POST', { select: COLUMNS, on_conflict: 'user_id,item_seq' }, token, body);
    if (rows.length > 1) throw invalidResponse();
    if (rows.length === 1) return savedMedicine(rows[0], owner, productId);
    // ON CONFLICT DO NOTHING returns []; read the existing row without overwriting
    // its original registration or learning completion timestamps.
    const existing = await get(owner, productId, token);
    if (!existing) throw new MyMedicinesError(409, 'MY_MEDICINES_RETRY', '등록 결과를 확인하지 못했어요. 내 약 목록을 다시 불러와 주세요.');
    return existing;
  }

  async function remove(ownerId: string, product: string, token: string): Promise<boolean> {
    const owner = userId(ownerId), productId = itemSeq(product);
    const rows = await request('DELETE', { select: COLUMNS, user_id: `eq.${owner}`, item_seq: `eq.${productId}` }, token);
    if (rows.length > 1) throw invalidResponse();
    if (!rows.length) return false;
    savedMedicine(rows[0], owner, productId);
    return true;
  }

  async function has(ownerId: string, product: string, token: string): Promise<boolean> {
    return (await get(ownerId, product, token)) !== null;
  }

  async function markLearned(ownerId: string, product: string, token: string): Promise<MyMedicine> {
    const owner = userId(ownerId), productId = itemSeq(product);
    const learnedAt = new Date().toISOString();
    const rows = await request('PATCH', { select: COLUMNS, user_id: `eq.${owner}`, item_seq: `eq.${productId}` }, token, { learned_at: learnedAt });
    if (!rows.length) throw new MyMedicinesError(404, 'MY_MEDICINE_NOT_FOUND', '내 약 목록에 없는 약이에요. 먼저 등록해 주세요.');
    if (rows.length !== 1) throw invalidResponse();
    const item = savedMedicine(rows[0], owner, productId);
    if (!item.learnedAt || Date.parse(item.learnedAt) !== Date.parse(learnedAt)) throw invalidResponse();
    return item;
  }

  async function savePlan(ownerId: string, product: string, input: unknown, token: string): Promise<MyMedicine> {
    const owner = userId(ownerId), productId = itemSeq(product);
    let plan: MedicationPlan | null;
    try { plan = input === null ? null : parseMedicationPlan(input); }
    catch (cause) { throw new MyMedicinesError(400, 'INVALID_MEDICATION_PLAN', cause instanceof MedicationPlanError ? cause.message : '복용 계획을 다시 입력해 주세요.'); }
    const rows = await request('PATCH', { select: COLUMNS, user_id: `eq.${owner}`, item_seq: `eq.${productId}` }, token, { medication_plan: plan });
    if (!rows.length) throw new MyMedicinesError(404, 'MY_MEDICINE_NOT_FOUND', '내 약 목록에 없는 약이에요. 먼저 등록해 주세요.');
    if (rows.length !== 1) throw invalidResponse();
    const item = savedMedicine(rows[0], owner, productId);
    if (JSON.stringify(item.plan) !== JSON.stringify(plan)) throw invalidResponse();
    return item;
  }

  return { list, add, remove, get, has, markLearned, savePlan };
}
