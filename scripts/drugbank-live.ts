/** Read-only public catalog probe. Never creates a patient/session/medicine record. */
import { loadEnv } from 'vite';
import { mkdir, writeFile } from 'node:fs/promises';
import { createCatalogService } from '../server/catalog-service';
import { createMedicineService } from '../server/medicine-service';
const env = { ...loadEnv('development', '..', ''), ...loadEnv('development', '.', '') };
const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const catalog = createCatalogService({ supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL, anonKey: key });
const checks = [];
for (const [ingredient, food, expected] of [
  ['Acetaminophen', '술', 'matched'], ['paracetamol', '맥주', 'matched'],
  ['amlodipine besylate', '자몽', 'matched'], ['Prednisolone acetate', '', 'matched'],
  ['Ferrous sulfate anhydrous', '', 'matched'],
  ['Acetaminophen', '무알코올 맥주', 'food_not_found'], ['not-a-drug', '우유', 'ingredient_not_found'],
]) {
  const result = await catalog.getInteractions(ingredient, food, key);
  if (result.status !== expected) throw new Error(`Unexpected state for public fixture ${ingredient}: ${result.status}`);
  checks.push({ ingredient, food, status: result.status, matchedIngredient: result.matchedIngredient, count: result.items.length, sources: [...new Set(result.items.map(row => row.source))] });
}
const medicine = createMedicineService({ apiKey: env.MFDS_API_KEY });
const products = await medicine.search('타이레놀');
const item = products.find(row => row.itemName.startsWith('타이레놀정500'));
if (!item) throw new Error('Public MFDS fixture not found');
const detail = await medicine.detail(item.itemSeq);
const result = await catalog.getInteractions(detail.ingredientEng[0], '술', key);
if (!result.items.length) throw new Error('MFDS -> DrugBank yielded no public fixture evidence');
checks.push({ product: detail.itemName, ingredient: detail.ingredientEng.join('/'), food: '술', status: result.status, count: result.items.length });
const report = { scope: 'Read-only actual MFDS and original Supabase DrugBank archive. Public product fixtures only; no account writes. Does not validate clinical safety.', checks, passed: true };
await mkdir('verification/access-fix', { recursive: true });
await writeFile('verification/access-fix/drugbank-live.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
