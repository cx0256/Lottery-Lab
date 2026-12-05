import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeHappy8Draw, parseHappy8Prizes, settleHappy8Plan } from '../src/happy8-prizes.js';

test('official 2026311 draw reproduces the five rows in the reference', () => {
  const draw = {
    numbers: [1,5,9,10,14,16,17,25,29,33,35,40,54,57,58,59,62,64,66,67],
    awards: { 0: 2, 5: 3, 6: 5, 7: 80, 8: 720, 9: 8000 }
  };
  const rows = [
    [14,17,23,53,58,61,63,66,75,77],
    [3,9,16,36,42,48,49,70,72,78],
    [6,14,23,27,32,40,52,57,63,78],
    [13,14,24,40,56,57,70,74,78,80],
    [7,12,13,15,38,39,49,71,75,78]
  ];
  const result = settleHappy8Plan(rows, draw, '2026311');
  assert.deepEqual(result.results.map(row => row.hits), [4,2,3,3,0]);
  assert.equal(result.wonCount, 1);
  assert.equal(result.total, 2);
  assert.equal(result.confirmed, 2);
});

test('all hit counts, rule change and actual payout overrides', () => {
  const make = (start, length) => Array.from({ length }, (_, i) => start+i);
  const rows = make(0, 11).map(hits => [...make(1, hits), ...make(21, 10-hits)]);
  const numbers = make(1, 20);
  const result = settleHappy8Plan(rows, { numbers }, '2025350');
  assert.deepEqual(result.results.map(row => row.money), [2,0,0,0,0,3,5,80,720,8000,null]);
  assert.equal(result.confirmed, 0);
  assert.equal(result.unknown, true);
  assert.equal(result.estimated, true);
  assert.equal(settleHappy8Plan(rows, { numbers }, '2025349').results[8].money, 800);
  const actual = settleHappy8Plan(rows, { numbers, top: 123456, awards: { 8: 680, 9: 0, 4: 999 } }, '2026311');
  assert.deepEqual(actual.results.slice(8).map(row => row.money), [680,8000,123456]);
  assert.equal(actual.results[4].won, false);
  assert.equal(actual.confirmed, 124136);
  assert.equal(settleHappy8Plan(rows, null, null).state, 'pending');
});

test('blank prize entries cannot become zero payouts or erase known amounts', () => {
  const parsed = parseHappy8Prizes([
    { type: 'x10z0', typemoney: '2' },
    { type: 'x10z9', typemoney: '8,000' },
    { type: 'x10z8', typemoney: ' ' },
    { type: 'x10z7', typemoney: null },
    { type: 'x10z10', typemoney: 0 }
  ]);
  assert.deepEqual(parsed, { top: null, awards: { 0: 2, 9: 8000 } });
  const saved = { numbers: [1,2], top: 123456, awards: { 8: 680 }, awardsConfirmed: true };
  const backup = { numbers: [2,1], top: null, awards: {}, awardsConfirmed: false };
  assert.deepEqual(mergeHappy8Draw(saved, backup), saved);
  assert.deepEqual(mergeHappy8Draw(saved, { ...backup, ...parsed }).awards, { 0: 2, 8: 680, 9: 8000 });
});
