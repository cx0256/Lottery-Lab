import { handleAIRequest } from './api-service.mjs';
import { thirdPartyFootballData, thirdPartyResultPage } from './third-party-feed.mjs';

const pendingUpdates = new Map();
const pendingDownloads = new Map();
const memoryCache = new Map();
const numberFields = [
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen',
  'eighteen', 'nineteen', 'twenty'
];

function download(url, referer) {
  if (pendingDownloads.has(url)) return pendingDownloads.get(url);
  const task = (async () => {
    const response = await fetch(url, {
      headers: { Referer: referer, 'User-Agent': 'Mozilla/5.0', Accept: '*/*' },
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) throw Error('Data source returned ' + response.status);
    return response.text();
  })().finally(() => pendingDownloads.delete(url));
  pendingDownloads.set(url, task);
  return task;
}

async function zhcw(parameters) {
  const query = new URLSearchParams({ ...parameters, lotteryId: '6', callback: 'kl8data' });
  return Promise.any(['https:', 'http:'].map(async protocol => {
    const raw = await download(protocol + '//jc.zhcw.com/port/client_json.php?' + query,
      'https://www.zhcw.com/kl8/');
    const match = /^\s*kl8data\((.*)\)\s*;?\s*$/.exec(raw);
    if (!match) throw Error('Invalid JSONP response');
    const data = JSON.parse(match[1]);
    if (data.resCode !== '000000') throw Error('Data source unavailable');
    return data;
  }));
}

async function backupHistory(issue) {
  const query = new URLSearchParams({ type: 'klb', page: '1', limit: issue ? '1' : '100' });
  if (issue) query.set('code', issue);
  const raw = await download('https://api.huiniao.top/interface/home/lotteryHistory?' + query,
    'https://api.huiniao.top/');
  const data = JSON.parse(raw);
  if (data.code !== 1 || !data.data?.data?.list?.length) throw Error('Backup data empty');
  return data.data;
}

function validateSales(data) {
  if (!/^20\d{5}$/.test(String(data.issue)) ||
      !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(data.saleEndTime) ||
      !Number.isFinite(Date.parse(data.saleEndTime.replace(' ', 'T') + '+08:00'))) {
    throw Error('Invalid sales period');
  }
  return data;
}

// 北京时间的“今天”，避免服务器 UTC 时区导致跨日偏差。
function beijingDateParts(now = Date.now()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
  });
  const [year, month, day] = fmt.format(new Date(now)).split('-').map(Number);
  return { year, month, day };
}
function pad2(n) { return String(n).padStart(2, '0'); }

async function salesData() {
  // 官方源优先：准确值优先于推算值。官方失败/超时（Cloudflare 出口被拦）才降级到备用。
  try {
    const data = await bounded(zhcw({ transactionType: '10001004' }), 6500);
    return validateSales({
      issue: data.issue, saleEndTime: data.saleEndTime, source: '中彩网', estimatedDeadline: false
    });
  } catch { /* 官方源不可用，降级到备用源 */ }
  return backupSales();
}

async function backupSales() {
  return backupHistory().then(data => {
    const row = data.last;
    if (!row || !/^20\d{5}$/.test(String(row.code)) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(String(row.day))) {
      throw Error('Backup data malformed');
    }
    const lastIssue = Number(row.code);
    const nextIssue = Number(row.next_code);
    const drawDay = Date.parse(String(row.day) + 'T00:00:00+08:00');
    if (!Number.isFinite(drawDay)) throw Error('Backup draw day invalid');

    // 首选慧鸟提供的下一期与截止时间（未过期时最可靠）。
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(row.next_open_time)) {
      const nextEnd = Date.parse(row.next_open_time.replace(' ', 'T') + '+08:00');
      if (Number.isFinite(nextEnd) && nextEnd > Date.now() && /^20\d{5}$/.test(String(row.next_code))) {
        return validateSales({
          issue: row.next_code, saleEndTime: row.next_open_time.slice(0, 10) + ' 21:00:00',
          source: '慧鸟数据（备用）', estimatedDeadline: true
        });
      }
    }

    // 备用源滞后时：快乐8每天开奖一期，按开奖日差推算当前期号。
    // 慧鸟 last.code 为“最近已开奖期”、next_code 为“次日待开奖期”。
    // 今天在售期号 = next_code + (今天 - 次日开奖日 的天数)；等价于 last.code + (今天 - 最近开奖日)。
    // 仅当最近开奖日在最近 15 天内才采信，避免脏数据导致期号严重偏离。
    const { year, month, day } = beijingDateParts();
    const todayStart = Date.UTC(year, month - 1, day);
    const elapsedDays = Math.round((todayStart - drawDay) / 86400000);
    if (elapsedDays < 0 || elapsedDays > 15) throw Error('Backup data too stale');
    const estimatedIssue = Number.isFinite(nextIssue) ? nextIssue + elapsedDays - 1 : lastIssue + elapsedDays;
    if (!/^20\d{5}$/.test(String(estimatedIssue))) throw Error('Estimated issue invalid');

    // 截止时间取北京时间当天 21:00；若今天 21:00 已过则顺延至次日。
    let saleDate = `${year}-${pad2(month)}-${pad2(day)}`;
    let end = Date.parse(saleDate + 'T21:00:00+08:00');
    if (end <= Date.now()) {
      const tomorrow = new Date(todayStart + 86400000);
      saleDate = `${tomorrow.getUTCFullYear()}-${pad2(tomorrow.getUTCMonth() + 1)}-${pad2(tomorrow.getUTCDate())}`;
      end = Date.parse(saleDate + 'T21:00:00+08:00');
    }
    return validateSales({
      issue: String(estimatedIssue), saleEndTime: saleDate + ' 21:00:00',
      source: '慧鸟推算（备用）', estimatedDeadline: true
    });
  });
}

function drawAwardsConfirmed(row) {
  if (row?.awardsConfirmed === true) return true;
  if (row?.awardsConfirmed === false) return false;
  const grades = Array.isArray(row?.prizegrades) ? row.prizegrades : [];
  // 选十玩法共 7 档（10、9、8、7、6、5、0）；缺档说明奖金额尚未公布完整。
  const types = new Set(grades
    .map(grade => String(grade?.type || '').trim().toLowerCase())
    .filter(type => /^x10z(10|[0-9])$/.test(type)));
  return types.size >= 7;
}

function validateDraws(data, issue) {
  const rows = data.result.filter(row => !issue || String(row.code) === issue);
  if (!rows.length) throw Error('Draw not published');
  for (const row of rows) {
    const numbers = String(row.red).split(/[\s,]+/).map(Number);
    if (!/^20\d{5}$/.test(String(row.code)) || numbers.length !== 20 ||
        new Set(numbers).size !== 20 || numbers.some(x => !Number.isInteger(x) || x < 1 || x > 80)) {
      throw Error('Invalid draw data');
    }
  }
  return { ...data, result: rows.sort((a, b) => String(b.code).localeCompare(String(a.code)))
    .map(row => ({ ...row, awardsConfirmed: drawAwardsConfirmed(row) })) };
}

async function guangxiDraws(issue) {
  const origin = 'https://www.gxcaipiao.com.cn';
  const html = await download(origin + '/notice/list/kl8/1.html', origin + '/');
  const result = [];
  for (const [, row] of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)];
    const code = cells[0]?.[1].trim();
    if (!/^20\d{5}$/.test(code) || (issue && code !== issue)) continue;
    const date = cells[1]?.[1].trim().match(/^\d{4}-\d{2}-\d{2}/)?.[0];
    const balls = cells[2]?.[1] || '';
    const numbers = [...balls.matchAll(/<span\b[^>]*class="ball red"[^>]*>\s*(\d{1,2})\s*<\/span>/gi)].map(match => match[1]);
    if (date && numbers.length === 20) {
      result.push({ code, date, red: numbers.join(','), prizegrades: [], awardsConfirmed: false });
    }
  }
  return validateDraws({ source: '广西福彩开奖公告', result }, issue);
}

export async function drawData(issue) {
  const official = (async () => {
    const query = new URLSearchParams(issue ?
      { name: 'kl8', issueStart: issue, issueEnd: issue, pageNo: '1', pageSize: '1', systemType: 'PC' } :
      { name: 'kl8', issueCount: '100', pageNo: '1', pageSize: '100', systemType: 'PC' });
    const raw = await download('https://www.cwl.gov.cn/cwl_admin/front/cwlkj/search/kjxx/findDrawNotice?' + query,
      'https://www.cwl.gov.cn/');
    const data = JSON.parse(raw);
    return validateDraws({ source: '中国福彩网', result: data.result || [] }, issue);
  })();
  const zhcwDraws = (async () => {
    const parameters = {
      transactionType: '10001001', type: issue ? '1' : '0',
      issueCount: issue ? '0' : '100', pageNum: '1', pageSize: '100'
    };
    if (issue) { parameters.startIssue = issue; parameters.endIssue = issue; }
    const data = await zhcw(parameters);
    return validateDraws({ source: '中彩网', result: (data.data || []).map(row => ({
      code: String(row.issue), red: row.frontWinningNum.replace(/\s+/g, ','), date: row.openTime,
      prizegrades: (row.winnerDetails || []).map(grade => ({
        type: grade.awardEtc, typemoney: grade.baseBetWinner?.awardMoney
      }))
    })) }, issue);
  })();
  try {
    return await Promise.any([official, zhcwDraws]);
  } catch {
    const result = await guangxiDraws(issue).catch(() => null) ||
      await backupHistory(issue).then(data => validateDraws({
        source: '慧鸟数据（备用）',
        result: data.data.list.map(row => ({
          code: String(row.code), red: numberFields.map(field => row[field]).join(','),
          date: row.day, prizegrades: [], awardsConfirmed: false
        }))
      }, issue)).catch(() => null);
    if (!result) throw Error('Draw not published');
    return result;
  }
}

export function freshness(path, data) {
  if (path === '/football-feed') return 60000;
  if (path === '/current') return 60000;
  if (path === '/recent') return 120000;
  // 官方源首次返回时可能只有号码、没有完整奖金额；这类结果必须短缓存，
  // 否则 24 小时内后台都不会再刷新，记录会一直停留在“待核实/未更新”。
  return data.result?.some(row => !drawAwardsConfirmed(row)) ? 60000 : 86400000;
}

function clientResponse(data, cacheState) {
  return Response.json(data, {
    headers: { 'Cache-Control': 'private, no-store', 'X-Data-Cache': cacheState }
  });
}

function bounded(promise, milliseconds) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve, reject) => { timer = setTimeout(() => reject(Error('Cache timeout')), milliseconds); })
  ]).finally(() => clearTimeout(timer));
}

function updateData(request, path, cache, cacheKey) {
  if (pendingUpdates.has(path)) return pendingUpdates.get(path);
  const task = (async () => {
    const data = path === '/football-feed' ? await footballData() : path === '/current' ? await salesData() :
      await drawData(path === '/recent' ? undefined : path.slice(6));
    const value = { ...data, fetchedAt: Date.now() };
    memoryCache.set(path, value);
    if (cache) {
      await bounded(cache.prepare(
        'INSERT INTO public_feed_cache (path, payload, fetched_at) VALUES (?, ?, ?) ' +
        'ON CONFLICT(path) DO UPDATE SET payload=excluded.payload, fetched_at=excluded.fetched_at ' +
        'WHERE excluded.fetched_at >= public_feed_cache.fetched_at'
      ).bind(cacheKey, JSON.stringify(value), value.fetchedAt).run(), 1500)
        .catch(error => console.warn('Data cache write failed', error.message));
    }
    return value;
  })().finally(() => pendingUpdates.delete(path));
  pendingUpdates.set(path, task);
  return task;
}

async function cachedData(request, path, environment, context) {
  const cache = environment?.DB;
  const cacheKey = path;
  let saved = memoryCache.get(path);
  if (!saved && cache) {
    try {
      const row = await bounded(cache.prepare('SELECT payload FROM public_feed_cache WHERE path = ?')
        .bind(cacheKey).first(), 1500);
      if (row) { saved = JSON.parse(row.payload); memoryCache.set(path, saved); }
    } catch (error) { console.warn('Data cache read failed', error.message); }
  }
  const canUseSaved = saved && (path !== '/current' || Date.parse(saved.saleEndTime.replace(' ', 'T') + '+08:00') > Date.now()) &&
    (path !== '/football-feed' || Date.now()-saved.fetchedAt < 5*60000);
  // 手动“查询开奖”必须绕过短缓存，避免用户点刷新仍拿到开奖前的 STALE 快照。
  if (new URL(request.url).searchParams.has('force')) {
    try {
      return clientResponse(await updateData(request, path, cache, cacheKey), 'MISS');
    } catch (error) {
      if (canUseSaved) return clientResponse(saved, 'STALE');
      console.warn('All data sources unavailable', error.message);
      return Response.json({ error: '数据暂未取得，请稍后重试' }, { status: 503 });
    }
  }
  if (saved) {
    const expires = path === '/current' ?
      Date.parse(saved.saleEndTime.replace(' ', 'T') + '+08:00') : Infinity;
    const age = Date.now() - saved.fetchedAt;
    if (age < freshness(path, saved) && Date.now() < expires) return clientResponse(saved, 'HIT');
    if (Date.now() < expires && context?.waitUntil && (path !== '/football-feed' || age < 5*60000)) {
      context.waitUntil(updateData(request, path, cache, cacheKey).catch(error =>
        console.warn('Background data refresh failed', error.message)));
      return clientResponse(saved, 'STALE');
    }
  }
  try {
    return clientResponse(await updateData(request, path, cache, cacheKey), 'MISS');
  } catch (error) {
    if (canUseSaved) return clientResponse(saved, 'STALE');
    console.warn('All data sources unavailable', error.message);
    return Response.json({ error: '数据暂未取得，请稍后重试' }, { status: 503 });
  }
}

async function serve(request, environment, context) {
  const path = new URL(request.url).pathname;
  const aiResponse=await handleAIRequest(request,environment,footballData,PREDICTION_METHOD,footballResultsData);
  if(aiResponse)return aiResponse;
  if (path === '/football-feed' || path === '/current' || path === '/recent' || /^\/draw\/20\d{5}$/.test(path)) {
    return cachedData(request, path, environment, context);
  }
  const file = files[path === '/index.html' ? '/' : path];
  if (!file) return new Response('Missing', { status: 404 });
  return new Response(Uint8Array.from(atob(file.data), character => character.charCodeAt(0)),
    { headers: { 'Content-Type': file.type } });
}

export default { fetch: serve };
export { footballData, salesData };
export function clearDataCache() { pendingDownloads.clear(); memoryCache.clear(); pendingUpdates.clear(); }

async function footballData() {
  return thirdPartyFootballData();
}
const footballResultsData = thirdPartyResultPage;

export async function backgroundAI(request,environment){return handleAIRequest(request,environment,footballData,PREDICTION_METHOD,footballResultsData,{internal:true,staged:true})}
