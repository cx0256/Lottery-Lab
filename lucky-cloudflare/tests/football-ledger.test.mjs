import test from 'node:test';
import assert from 'node:assert/strict';
import { officialFootballResult, footballPlanReview } from '../football-ledger.mjs';

const row = overrides => ({
  matchId: 2042726,
  matchDate: '2026-11-13',
  allHomeTeam: '新加坡',
  allAwayTeam: '巴拉圭',
  homeTeam: '新加坡',
  awayTeam: '巴拉圭',
  homeTeamId: 917,
  awayTeamId: 418,
  sectionsNo1: '1:2',
  sectionsNo999: '1:4',
  matchResultStatus: '2',
  poolStatus: '',
  ...overrides
});

test('official result accepts completed match even when poolStatus is empty', () => {
  const result = officialFootballResult(row());
  assert.equal(result.status, 'final');
  assert.equal(result.home, 1);
  assert.equal(result.away, 4);
  assert.equal(result.halfHome, 1);
  assert.equal(result.halfAway, 2);
});

test('official result still accepts Payout and marks abnormal matches for review', () => {
  assert.equal(officialFootballResult(row({ poolStatus: 'Payout' })).status, 'final');
  assert.equal(officialFootballResult(row({ matchResultStatus: '3' })).status, 'review');
  assert.equal(officialFootballResult(row({ sectionsNo999: '取消' })).status, 'review');
  assert.equal(officialFootballResult(row({ matchResultStatus: '2', sectionsNo999: '' })).status, 'review');
  assert.equal(officialFootballResult(row({ matchResultStatus: '1' })).status, 'pending');
});

test('plan review settles as soon as every leg has a final result', () => {
  const plan = {
    legs: [
      { matchId: '2042726', market: 'had', code: 'a', sp: 2, home: '新加坡', away: '巴拉圭', homeId: 917, awayId: 418, matchDate: '2026-11-13', kickoff: 1 },
      { matchId: '2042727', market: 'ttg', code: 's3', sp: 2, home: '摩尔多瓦', away: '哈萨克斯坦', homeId: 1, awayId: 2, matchDate: '2026-11-14', kickoff: 1 }
    ],
    multiple: 1
  };
  const results = new Map([
    ['2042726', officialFootballResult(row())],
    ['2042727', officialFootballResult(row({ matchId: 2042727, matchDate: '2026-11-14', allHomeTeam: '摩尔多瓦', allAwayTeam: '哈萨克斯坦', homeTeam: '摩尔多瓦', awayTeam: '哈萨克斯坦', homeTeamId: 1, awayTeamId: 2, sectionsNo1: '1:0', sectionsNo999: '2:1' }))]
  ]);
  const review = footballPlanReview(plan, results);
  assert.equal(review.state, 'won');
  assert.equal(review.complete, true);
  assert.deepEqual(review.reviews.map(item => item.state), ['correct', 'correct']);
});
