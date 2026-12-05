import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateTicketQuality, exactSwapDelta, generateJackpotRows, jackpotChanceText, popularityPenalty, winningDrawCount } from '../src/happy8-jackpot.js';

// Independently computed C(70,10), the number of 20-ball draws containing one ticket.
const single = 396704524216n;
function optimum(n) {
  return BigInt(n) * single - BigInt(n * (n - 1) / 2 + 60 * Math.max(0, n * 10 - 80));
}
function assertNewRows(rows, count, previous = []) {
  const used = new Set(previous.map(row => [...row].sort((a, b) => a - b).join(',')));
  assert.equal(rows.length, count);
  for (const row of rows) {
    assert.equal(row.length, 10);
    assert.equal(new Set(row).size, 10);
    assert.ok(row.every(n => Number.isInteger(n) && n >= 1 && n <= 80));
    assert.deepEqual(row, [...row].sort((a, b) => a - b));
    assert.ok(!used.has(row.join(',')));
    used.add(row.join(','));
  }
}

test('every fresh batch size attains the combinatorial maximum by default (smallPrizeWeight=0)', () => {
  for (let n = 1; n <= 10; n++) {
    for (let run = 0; run < 12; run++) {
      const rows = generateJackpotRows(n);
      assertNewRows(rows, n);
      assert.equal(new Set(rows.flat()).size, Math.min(80, n * 10));
      assert.equal(winningDrawCount(rows), optimum(n));
    }
  }
  for (const n of [0, 51, 2.5]) assert.throws(() => generateJackpotRows(n), RangeError);
  for (const w of [-0.1, 1.1, NaN]) assert.throws(() => generateJackpotRows(2, [], { smallPrizeWeight: w }), RangeError);
});

test('accumulating two batches of 10 reaches 20 distinct rows and estimates chance cleanly', () => {
  const first = generateJackpotRows(10);
  const second = generateJackpotRows(10, first);
  assertNewRows(second, 10, first);
  const combined = [...first, ...second];
  assert.equal(combined.length, 20);
  assert.match(jackpotChanceText(combined), /^本次 20 注，至少一注十中十约为 1 \/ /);
  const twentyAtOnce = generateJackpotRows(20);
  assertNewRows(twentyAtOnce, 20);
});

test('balanced mode (smallPrizeWeight=1) keeps pairwise overlap <= 1 and beats random on both fronts', () => {
  for (let n = 1; n <= 10; n++) {
    const rows = generateJackpotRows(n, [], { smallPrizeWeight: 1 });
    assertNewRows(rows, n);
    for (let i = 0; i < rows.length; i++) {
      for (let j = 0; j < i; j++) {
        const overlap = rows[i].filter(v => rows[j].includes(v)).length;
        assert.equal(overlap, 1);
      }
    }
    const expected = BigInt(n) * single - BigInt(n * (n - 1) / 2) * 61n;
    assert.equal(winningDrawCount(rows), expected);
  }
});

test('jointly appending to compatible saved tickets reaches the same optimum as a fresh batch', () => {
  for (let before = 1; before <= 7; before++) {
    const saved = Object.freeze(generateJackpotRows(before, [], { smallPrizeWeight: 0 }).map(row => Object.freeze(row.reverse())));
    for (let n = 1; before + n <= 10; n++) {
      const extra = generateJackpotRows(n, saved, { smallPrizeWeight: 0 });
      assertNewRows(extra, n, saved);
      assert.equal(winningDrawCount([...saved, ...extra]), optimum(before + n));
    }
  }
  const nineFromTen = generateJackpotRows(10, [], { smallPrizeWeight: 0 }).slice(1);
  const last = generateJackpotRows(1, nineFromTen, { smallPrizeWeight: 0 });
  assert.equal(winningDrawCount([...nineFromTen, ...last]), optimum(10));
});

test('eight fixed disjoint tickets force the ninth to reuse at least two pairs of numbers', () => {
  const saved = generateJackpotRows(8, [], { smallPrizeWeight: 0 });
  const [extra] = generateJackpotRows(1, saved, { smallPrizeWeight: 0 });
  assertNewRows([extra], 1, saved);
  const overlaps = saved.map(row => row.filter(n => extra.includes(n)).length);
  assert.deepEqual(overlaps.sort((a, b) => a - b), [1, 1, 1, 1, 1, 1, 2, 2]);
  assert.equal(winningDrawCount([...saved, extra]), optimum(8) + single - 6n * 61n - 2n * 1891n);
});

test('exact odds count duplicate and triple-win events correctly', () => {
  const common = Array.from({ length: 9 }, (_, i) => i + 1);
  const rows = [10, 11, 12].map(last => [...common, last]);
  const expectedPair = single * 10n / 70n; // C(69,9)
  const expectedTriple = expectedPair * 9n / 69n; // C(68,8)
  assert.equal(winningDrawCount([...rows, [...rows[0]].reverse()]), 3n * single - 3n * expectedPair + expectedTriple);
  const duplicate = [...rows[0]].reverse();
  const extra = generateJackpotRows(9, [rows[0], duplicate], { smallPrizeWeight: 0 });
  assert.equal(winningDrawCount([rows[0], duplicate, ...extra]), optimum(10));
  assert.match(jackpotChanceText([duplicate], [rows[0]]), /合计 1 组不同号码.*8,911,711/);
});

test('large same-issue ledgers avoid duplicates and display the exact odds for the new batch', () => {
  const saved = Array.from({ length: 80 }, (_, start) =>
    Array.from({ length: 10 }, (_, i) => (start + i) % 80 + 1));
  const extra = generateJackpotRows(10, saved);
  assertNewRows(extra, 10, saved);
  assert.match(jackpotChanceText(extra, saved), /^本次 10 注（本期另有 80 组未纳入）/);
  assert.match(jackpotChanceText(extra), /^本次 10 注，/);
  assert.match(jackpotChanceText(generateJackpotRows(10)), /891,171/);
});

test('saved rows are validated before scoring and generating', () => {
  const invalid = [Array.from({ length: 10 }, (_, i) => i + 81)];
  const picked = generateJackpotRows(1);
  assert.throws(() => generateJackpotRows(1, invalid), RangeError);
  assert.throws(() => winningDrawCount(invalid), RangeError);
  assert.throws(() => jackpotChanceText(picked, invalid), RangeError);
  assert.throws(() => winningDrawCount([[]]), RangeError);
  assert.throws(() => winningDrawCount([[1, 1, 2, 3, 4, 5, 6, 7, 8, 9]]), RangeError);
});

test('exact swap delta matches a full recount', () => {
  const tickets = generateJackpotRows(3);
  const oldValue = tickets[0][0];
  const used = new Set(tickets.flat());
  const newValue = Array.from({ length: 80 }, (_, i) => i + 1).find(value => !used.has(value));
  const next = tickets.map((row, index) => index === 0
    ? row.map(value => value === oldValue ? newValue : value)
    : row);
  assert.equal(exactSwapDelta(tickets, 0, oldValue, newValue),
    winningDrawCount(next) - winningDrawCount(tickets));
});

test('appending to a constrained ledger refines a locally suboptimal candidate', () => {
  const saved = Array.from({ length: 8 }, (_, i) => Array.from({ length: 10 }, (_, j) => i * 10 + j + 1));
  saved[0] = [1, 10, 11, 12, 21, 31, 41, 51, 61, 71];
  const nativeRandom = Math.random;
  let extra;
  try {
    Math.random = () => 0;
    extra = generateJackpotRows(2, saved, { smallPrizeWeight: 0 });
  } finally {
    Math.random = nativeRandom;
  }
  assertNewRows(extra, 2, saved);
  assert.equal(winningDrawCount([...saved, ...extra]), 3967045239145n);
});

test('anti-popularity optimization lowers collision penalty while preserving optimum(n)', () => {
  const recentDraw = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
  let optSum = 0;
  let rawSum = 0;
  const runs = 30;
  for (let i = 0; i < runs; i++) {
    const optRows = generateJackpotRows(10, [], { antiPopularity: true, recentDraw });
    const rawRows = generateJackpotRows(10, [], { antiPopularity: false, recentDraw });
    assert.equal(winningDrawCount(optRows), optimum(10));
    assert.equal(winningDrawCount(rawRows), optimum(10));
    optSum += optRows.reduce((acc, row) => acc + popularityPenalty(row, recentDraw), 0);
    rawSum += rawRows.reduce((acc, row) => acc + popularityPenalty(row, recentDraw), 0);
  }
  assert.ok(optSum < rawSum, `expected antiPopularity penalty (${optSum}) < raw (${rawSum})`);
  const risky = evaluateTicketQuality([[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]], recentDraw);
  assert.equal(risky.level, 'high');
  assert.ok(risky.avgPenalty > 50);
  const safe = evaluateTicketQuality([[7, 19, 28, 35, 42, 51, 59, 64, 73, 80]], recentDraw);
  assert.equal(safe.level, 'low');
  assert.equal(safe.avgPenalty, 0);
  for (const t of [0, 129, 1.5]) {
    assert.throws(() => generateJackpotRows(2, [], { antiPopTrials: t }), RangeError);
  }
});
