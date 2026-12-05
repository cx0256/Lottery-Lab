import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { settleHappy8Plan } from '../src/happy8-prizes.js';
import { formatPrize, shareFileNameFor, shareText } from '../src/happy8-share.js';
import {
  computeModelLeaderboard,
  computeMonthlyTrend,
  isTransientSaveError,
  mergeOutboxBets,
  renderModelLeaderboardHTML,
  renderMonthlyTrendHTML
} from '../src/records-analytics.js';

test('monthly trend aggregates last 6 months in Shanghai timezone and renders SVG chart', () => {
  const now = Date.parse('2026-12-04T10:00:00+08:00');
  const draws = {
    '2026310': { numbers: Array.from({ length: 20 }, (_, i) => i + 1), awards: { 0: 2, 7: 80 } }
  };
  const bets = [
    {
      id: 'a'.repeat(32),
      issue: '2026310',
      time: Date.parse('2026-11-20T20:00:00+08:00'),
      rows: [
        [1, 2, 3, 4, 5, 6, 7, 21, 22, 23], // 7 hits -> 80 元
        [31, 32, 33, 34, 35, 36, 37, 38, 39, 40] // 0 hits -> 2 元
      ]
    },
    {
      id: 'b'.repeat(32),
      issue: '2026320',
      time: Date.parse('2026-12-03T19:00:00+08:00'),
      rows: [[11, 12, 13, 14, 15, 16, 17, 18, 19, 20]] // pending draw -> 0 confirmed
    }
  ];
  const trend = computeMonthlyTrend(bets, draws, settleHappy8Plan, now, 6);
  assert.equal(trend.items.length, 6);
  assert.equal(trend.items[4].ym, '2026-11');
  assert.equal(trend.items[4].spent, 4);
  assert.equal(trend.items[4].returned, 82);
  assert.equal(trend.items[5].ym, '2026-12');
  assert.equal(trend.items[5].spent, 2);
  assert.equal(trend.items[5].returned, 0);
  assert.equal(trend.totalSpent, 6);
  assert.equal(trend.totalReturned, 82);

  const html = renderMonthlyTrendHTML(trend);
  assert.match(html, /近 6 个月收支趋势/);
  assert.match(html, /<svg class="trend-svg"/);
  assert.equal(renderMonthlyTrendHTML(computeMonthlyTrend([], {}, settleHappy8Plan, now, 6)), '');
});

test('model leaderboard ranks models by primary hit rate and handles summary ai-jobs', () => {
  const jobs = [
    { id: 'job-1', status: 'completed', providerName: 'Google', modelId: 'gemini-pro', matchCount: 3 },
    { id: 'job-2', status: 'completed', providerName: 'DeepSeek', modelId: 'deepseek-chat', matchCount: 2 }
  ];
  const primaryRows = [
    { jobId: 'job-1', provider: 'Google', model: 'gemini-pro', state: 'correct' },
    { jobId: 'job-1', provider: 'Google', model: 'gemini-pro', state: 'correct' },
    { jobId: 'job-1', provider: 'Google', model: 'gemini-pro', state: 'incorrect' },
    { jobId: 'job-2', provider: 'DeepSeek', model: 'deepseek-chat', state: 'incorrect' },
    { jobId: 'job-2', provider: 'DeepSeek', model: 'deepseek-chat', state: 'pending' }
  ];
  const plans = [
    { source: 'ai', provider: 'Google', model: 'gemini-pro', settlement: { state: 'won' } }
  ];
  const board = computeModelLeaderboard(jobs, primaryRows, plans);
  assert.equal(board.length, 2);
  assert.equal(board[0].label, 'Google / gemini-pro');
  assert.equal(board[0].hitRate, 66.7);
  assert.equal(board[0].wonPlans, 1);
  assert.equal(board[1].label, 'DeepSeek / deepseek-chat');
  assert.equal(board[1].hitRate, 0);

  const html = renderModelLeaderboardHTML(board);
  assert.match(html, /模型胜率排行榜/);
  assert.match(html, /66\.7%/);
});

test('offline outbox helpers deduplicate synced records and classify transient errors', () => {
  const remote = [{ id: '1', time: 100, rows: [] }, { id: '2', time: 200, rows: [] }];
  const outbox = [{ id: '2', time: 200, rows: [] }, { id: '3', time: 300, rows: [] }];
  const merged = mergeOutboxBets(remote, outbox);
  assert.deepEqual(merged.map(b => [b.id, !!b.offlinePending]), [
    ['3', true],
    ['2', false],
    ['1', false]
  ]);
  assert.equal(isTransientSaveError(new Error('读取数据超时或连接中断')), true);
  assert.equal(isTransientSaveError(new Error('快乐8投注格式无效')), false);
  assert.equal(isTransientSaveError(new Error('401 未登录')), false);
});

test('extracted share module formats text and filenames and build injects SW hash', () => {
  const bet = { id: 'abcdef1234567890abcdef1234567890', issue: '2026318', time: 1700000000000, rows: [[10, 2, 1, 3, 4, 5, 6, 7, 8, 9]] };
  assert.equal(formatPrize(80), '80 元');
  assert.equal(shareFileNameFor(bet), '快乐8投注号码-2026318-1注.png');
  assert.match(shareText(bet, { state: 'pending' }), /01\. 01 02 03 04 05 06 07 08 09 10/);

  const built = fs.readFileSync(new URL('../dist/server/index.js', import.meta.url), 'utf8');
  const marker = 'const files = ';
  const start = built.indexOf(marker) + marker.length;
  const end = built.indexOf(';\nconst PREDICTION_METHOD = ');
  const files = JSON.parse(built.slice(start, end));
  assert.ok(files['/happy8-share.js'], 'expected /happy8-share.js in bundle');
  assert.ok(files['/records-analytics.js'], 'expected /records-analytics.js in bundle');
  const swDecoded = Buffer.from(files['/sw.js'].data, 'base64').toString('utf8');
  assert.doesNotMatch(swDecoded, /__BUILD_CACHE_NAME__/);
  assert.match(swDecoded, /happy-eight-shell-[0-9a-f]{12}/);
});
