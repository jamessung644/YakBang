import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMedicineLabel } from '../src/lib/medicine-label';

test('separates a full Korean product name, explicit strength and trailing ingredient without changing identity', () => {
  const fullName = '타이레놀정500밀리그람(아세트아미노펜)';
  assert.deepEqual(formatMedicineLabel(fullName), {
    name: '타이레놀정', strength: '500mg', secondary: '아세트아미노펜', fullName,
  });
  assert.equal(formatMedicineLabel('놀텍정10밀리그램(일라프라졸)').strength, '10mg');
  assert.equal(formatMedicineLabel('타이레놀500mg').name, '타이레놀');
});

test('preserves release/formulation and brand numbers rather than inferring equivalent products', () => {
  assert.equal(formatMedicineLabel('타이레놀8시간이알서방정650밀리그램').name, '타이레놀8시간이알서방정');
  assert.equal(formatMedicineLabel('오메가3연질캡슐1000mg').name, '오메가3연질캡슐');
  for (const name of ['메트포르민500mg서방정', '어떤약정500mg(서방형)', '비타민B12500mg']) {
    const result = formatMedicineLabel(name);
    assert.equal(result.name, name);
    assert.equal(result.strength, null);
  }
  assert.equal(formatMedicineLabel('비타민B12 500mg').name, '비타민B12');
});

test('keeps complete combination strengths and concentrations without conversion or arithmetic', () => {
  for (const [input, strength] of [
    ['복합정5/500밀리그램', '5/500mg'],
    ['복합정5mg/500mg', '5mg/500mg'],
    ['복합정5mg + 500mg', '5mg+500mg'],
    ['시럽500mg/5mL', '500mg/5mL'],
    ['연고0.1%', '0.1%'],
    ['비타민정50,000국제단위', '50,000IU'],
    ['어떤약정25마이크로그램', '25μg'],
  ]) assert.equal(formatMedicineLabel(input).strength, strength, input);
});

test('unknown, incomplete and malformed identities remain intact', () => {
  for (const name of ['어떤약정500', '어떤약정500단위', '어떤약정1,23mg', '어떤약정5-500mg', '어떤약정500mg(미완성', '500mg', '']) {
    const result = formatMedicineLabel(name);
    assert.equal(result.name, name);
    assert.equal(result.strength, null);
    assert.equal(result.fullName, name);
  }
  assert.equal(formatMedicineLabel('어떤약정(복합성분)(설명)').name, '어떤약정(복합성분)(설명)');
  assert.equal(formatMedicineLabel('어떤약정10mg(성분(수화물))').secondary, '성분(수화물)');
});
