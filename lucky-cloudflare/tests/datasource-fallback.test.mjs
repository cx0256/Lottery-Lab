import test from 'node:test';
import assert from 'node:assert/strict';
import { salesData, drawData, clearDataCache, freshness } from '../server.mjs';

const nativeFetch = globalThis.fetch;

test('official Guangxi archive recovers the requested draw without inventing prize amounts', async () => {
  clearDataCache();
  const numbers = [1,5,9,10,14,16,17,25,29,33,35,40,54,57,58,59,62,64,66,67];
  const balls = numbers.map(n => '<span class="ball red">' + n + '</span>').join('');
  globalThis.fetch = async url => String(url).includes('www.gxcaipiao.com.cn')
    ? new Response('<tr><td>2026311</td><td>2026-11-21(六)</td><td>' + balls + '</td></tr>')
    : new Response('', { status: 503 });
  try {
    const result = await drawData('2026311');
    assert.equal(result.source, '广西福彩开奖公告');
    assert.deepEqual(result.result, [{
      code: '2026311', date: '2026-11-21', red: numbers.join(','),
      prizegrades: [], awardsConfirmed: false
    }]);
    await assert.rejects(() => drawData('2026310'));
  } finally { globalThis.fetch = nativeFetch; }
});

function mockSources({ zhcwOk, last, day, nextCode, nextOpenTime }) {
  clearDataCache();
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('jc.zhcw.com')) {
      if (!zhcwOk) return new Response('error code: 520', { status: 520 });
      return new Response('kl8data(' + JSON.stringify({
        issue: '2026307', saleEndTime: '2026-11-17 21:00:00', resCode: '000000'
      }) + ')', { status: 200 });
    }
    if (u.includes('api.huiniao.top')) {
      const row = { code: last, day, one: '01', next_code: nextCode, next_open_time: nextOpenTime };
      return Response.json({ code: 1, data: { last: row, data: { list: [row] } } });
    }
    throw Error('Unexpected request: ' + u);
  };
}

test('official source wins when available (not estimated)', async () => {
  mockSources({ zhcwOk: true, last: '2026304', day: '2026-11-14', nextCode: '2026305', nextOpenTime: '2026-11-15 21:30:00' });
  try {
    const data = await salesData();
    assert.equal(data.issue, '2026307');
    assert.equal(data.estimatedDeadline, false);
    assert.equal(data.source, '中彩网');
  } finally { globalThis.fetch = nativeFetch; }
});

test('stale backup: estimate current issue from draw day when official blocked', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-11-17T08:00:00+08:00') });
  // 慧鸟最新开奖 2026304(2026-11-14)，next_code=2026305、截止时间已过期（滞后场景）。
  // 今天北京时间 2026-11-17，应推算在售期号 2026307。
  mockSources({ zhcwOk: false, last: '2026304', day: '2026-11-14', nextCode: '2026305', nextOpenTime: '2026-11-15 21:30:00' });
  try {
    const data = await salesData();
    assert.equal(data.issue, '2026307');
    assert.equal(data.estimatedDeadline, true);
    assert.match(data.source, /备用/);
    assert.match(data.saleEndTime, /^\d{4}-\d{2}-\d{2} 21:00:00$/);
  } finally { globalThis.fetch = nativeFetch; }
});

test('stale backup beyond 15 days is rejected instead of returning wrong issue', async () => {
  mockSources({ zhcwOk: false, last: '2026010', day: '2026-01-01', nextCode: '2026011', nextOpenTime: '2026-01-02 21:30:00' });
  try {
    await assert.rejects(() => salesData());
  } finally { globalThis.fetch = nativeFetch; }
});

test('draw cache stays short while prize grades are incomplete', () => {
  const grades = ['x10z10', 'x10z9', 'x10z8', 'x10z7', 'x10z6', 'x10z5', 'x10z0']
    .map(type => ({ type, typemoney: '1' }));
  assert.equal(freshness('/draw/2026313', { result: [{ code: '2026313', prizegrades: grades }] }), 86400000);
  assert.equal(freshness('/draw/2026313', { result: [{ code: '2026313', prizegrades: grades.slice(0, 2) }] }), 60000);
  assert.equal(freshness('/draw/2026313', { result: [{ code: '2026313', awardsConfirmed: false, prizegrades: grades }] }), 60000);
});

test('official draw rows carry an awards-confirmed flag derived from prize grades', async () => {
  clearDataCache();
  const numbers = [1,5,9,10,14,16,17,25,29,33,35,40,54,57,58,59,62,64,66,67];
  const grades = ['x10z10', 'x10z9', 'x10z8', 'x10z7', 'x10z6', 'x10z5', 'x10z0']
    .map(type => ({ type, typemoney: type === 'x10z10' ? '0' : '1' }));
  globalThis.fetch = async url => String(url).includes('www.cwl.gov.cn')
    ? Response.json({ result: [{ code: '2026313', red: numbers.join(','), prizegrades: grades }] })
    : new Response('', { status: 503 });
  try {
    const data = await drawData('2026313');
    assert.equal(data.source, '中国福彩网');
    assert.equal(data.result[0].awardsConfirmed, true);
    assert.equal(freshness('/draw/2026313', data), 86400000);
  } finally { globalThis.fetch = nativeFetch; }
});
