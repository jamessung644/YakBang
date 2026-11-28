import assert from 'node:assert/strict';
import test from 'node:test';
import { searchInteractions } from '../src/lib/search';
import type { Interaction } from '../src/types';

const base = {
  title: '참고 정보', explanation: '설명', action: '원문 확인',
  source: { label: '시험용 자료', url: 'https://example.test' },
};
const items: Interaction[] = [
  { ...base, id: 'simva-grapefruit', drug: '심바스타틴', drugAliases: ['Simvastatin'], food: '자몽', foodAliases: ['Grapefruit', '자몽 주스'] },
  { ...base, id: 'warfarin-k', drug: '와파린', drugAliases: ['Warfarin'], food: '비타민 K', foodAliases: ['Vitamin K', '녹색 채소'] },
  { ...base, id: 'thyroxine-calcium', drug: '레보티록신', drugAliases: ['Levothyroxine'], food: '칼슘', foodAliases: ['Calcium', '칼슘 보충제'] },
];

test('empty queries list the catalogue without mutating it', () => {
  const snapshot = JSON.stringify(items);
  assert.deepEqual(searchInteractions(items, ' ', ''), items);
  assert.equal(JSON.stringify(items), snapshot);
});

test('normalizes case, Unicode width and whitespace in both fields', () => {
  assert.deepEqual(searchInteractions(items, 'ＳＩＭＶＡＳＴＡＴＩＮ', ' grape fruit ').map((x) => x.id), ['simva-grapefruit']);
  assert.deepEqual(searchInteractions(items, '와 파린', '비타민K').map((x) => x.id), ['warfarin-k']);
});

test('medicine and food criteria must match the same record', () => {
  assert.deepEqual(searchInteractions(items, '와파린', '자몽'), []);
  assert.deepEqual(searchInteractions(items, '', '칼슘').map((x) => x.id), ['thyroxine-calcium']);
  assert.deepEqual(searchInteractions(items, 'warfarin', '').map((x) => x.id), ['warfarin-k']);
});

test('only declared aliases and literal partial searches match', () => {
  assert.equal(searchInteractions(items, '심바', '자몽주스').length, 1);
  assert.equal(searchInteractions(items, '와파린', '녹색채소').length, 1);
  assert.deepEqual(searchInteractions(items, '아토르바스타틴', '자몽'), []);
  assert.deepEqual(searchInteractions(items, 'simvastatni', '자몽'), []);
  assert.deepEqual(searchInteractions(items, '알수없는약', '우유'), []);
});
