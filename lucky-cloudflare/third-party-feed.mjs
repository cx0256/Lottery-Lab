// 500 彩票网竞彩足球数据源。仅解析页面公开呈现的竞彩 SP，不使用推算或替代值。
// 输出结构与官方 getMatchCalculatorV1 保持一致，方便现有选单、研究和核验链路复用。
import { decodeGB2312 } from './gb2312.mjs';
const FEEDS = [
  ['https://trade.500.com/jczq/', 'base'],
  ['https://trade.500.com/jczq/?playid=271&g=2', 'crs'],
  ['https://trade.500.com/jczq/?playid=270&g=2', 'ttg'],
  ['https://trade.500.com/jczq/?playid=272&g=2', 'hafu']
];
export const THIRD_PARTY_SOURCE = '500彩票网（第三方竞彩数据）';

export const RESULT_SOURCE = '500彩票网（第三方竞彩赛果）';

export async function thirdPartyResultPage(salesDate) {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(salesDate)) throw Error('赛果日期格式无效');
  const sourceUrl = 'https://zx.500star.com/jczq/kaijiang.php?playid=0&d=' + salesDate;
  const html = await downloadPage(sourceUrl);
  if (!html.includes('id="date" name="date" value="' + salesDate + '"')) throw Error('第三方赛果页面日期不符');
  const results = [];
  for (const row of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)]
      .map(cell => cell[1].replace(/<[^>]+>/g, '').trim());
    const [num, , time, homeName, , awayName, score] = cells;
    if (!/^周[一二三四五六日]\d{3}$/.test(num) || !/^\d{2}-\d{2} \d{2}:\d{2}$/.test(time)) continue;
    const result = /^(?:\((\d{1,2}):(\d{1,2})\)\s*)?(\d{1,2}):(\d{1,2})$/.exec(score);
    const ids = new Set([...row[1].matchAll(/\bzid="(\d+)"/g)].map(id => id[1]));
    // The payout cells distinguish published results from an unconfirmed score.
    const hasPayout = [...row[1].matchAll(/stat="(?:NSPF|SPF)"[^>]*>\s*(\d+\.\d+)\s*</g)]
      .some(sp => Number(sp[1]) > 0);
    if (!result || !hasPayout || ids.size !== 1 || !homeName || !awayName) continue;
    const [, hh, ha, h, a] = result;
    results.push({ sourceId: [...ids][0], num, time, homeName, awayName, home: Number(h), away: Number(a),
      halfHome: hh === undefined ? null : Number(hh), halfAway: ha === undefined ? null : Number(ha),
      source: RESULT_SOURCE, sourceUrl, rawScore: score });
  }
  return results;
}

export function matchThirdPartyResults(date, tracked, rows, now = Date.now()) {
  const results = [];
  for (const match of tracked) {
    if (match.matchDate !== date || !Number.isFinite(match.kickoff) || match.kickoff >= now) continue;
    const time = new Date(match.kickoff + 8 * 3600000).toISOString().slice(5, 16).replace('T', ' ');
    const candidates = rows.filter(row => row.time === time &&
      (match.num ? row.num === match.num : row.sourceId === String(match.matchId)) &&
      [match.home, match.homeFull].includes(row.homeName) && [match.away, match.awayFull].includes(row.awayName));
    const signatures = new Set(candidates.map(row => [row.sourceId, row.rawScore].join('|')));
    if (signatures.size !== 1) continue;
    results.push({ ...candidates[0], matchId: String(match.matchId), matchDate: date, status: 'final', fetchedAt: now });
  }
  return results;
}

async function downloadPage(url) {
  const response = await fetch(url, {
    headers: { Referer: 'https://www.500.com/', 'User-Agent': 'Mozilla/5.0', Accept: 'text/html' },
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw Error('第三方赛单读取失败：' + response.status);
  return decodeGB2312(await response.arrayBuffer());
}
const attr = (tag, name) => {
  const m = new RegExp('data-' + name + '="([^"]*)"').exec(tag);
  return m ? m[1] : '';
};
const num = value => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
};
const hadCode = value => ({ '3': 'h', '1': 'd', '0': 'a' }[value]);
const crsCode = value => {
  if (value === '胜其它') return 's1sh';
  if (value === '平其它') return 's1sd';
  if (value === '负其它') return 's1sa';
  const m = /^(\d+):(\d+)$/.exec(value || '');
  if (!m) return null;
  const h = Number(m[1]), a = Number(m[2]);
  if (h > 9 || a > 9) return null;
  return 's' + String(h).padStart(2, '0') + 's' + String(a).padStart(2, '0');
};
const hafuCode = value => {
  const parts = String(value || '').split('-');
  if (parts.length !== 2) return null;
  const map = { '3': 'h', '1': 'd', '0': 'a' };
  return map[parts[0]] && map[parts[1]] ? map[parts[0]] + map[parts[1]] : null;
};
function buttons(block, type, mapper) {
  const out = {};
  for (const m of block.matchAll(new RegExp('data-type="' + type + '"\\s+data-value="([^"]*)"\\s+data-sp="([^"]*)"', 'g'))) {
    const code = mapper(m[1]), sp = num(m[2]);
    if (code && sp) out[code] = sp;
  }
  return out;
}
function section(row, marker) {
  const at = row.indexOf(marker);
  if (at < 0) return '';
  const rest = row.slice(at + marker.length);
  const end = rest.search(/itm-rangB\d|<\/td>/);
  return end < 0 ? rest : rest.slice(0, end);
}
function availability(subactive) {
  const parts = new Map(String(subactive || '').split(',').map(item => {
    const [key, value] = item.split(':');
    return [key, Number(value) || 0];
  }));
  return (gg, dg) => ({
    allUp: (parts.get(gg) || 0) > 0,
    single: (parts.get(dg) || 0) > 0
  });
}
function parsePage(html, kind, now) {
  const rows = new Map();
  for (const m of html.matchAll(/<tr class="bet-tb-tr"([^>]*)>([\s\S]*?)(?=<tr class="bet-tb-tr"|<\/tbody>)/g)) {
    const tag = m[1], row = m[2], id = attr(tag, 'id');
    if (!id || rows.has(id)) continue;
    const date = attr(tag, 'matchdate'), time = attr(tag, 'matchtime');
    const end = attr(tag, 'buyendtime');
    const kickoff = Date.parse(date + 'T' + (time.length === 5 ? time + ':00' : time) + '+08:00');
    const subactive = attr(tag, 'subactive'), can = availability(subactive);
    const had = can('nspfgg', 'nspfdg'), hhad = can('spfgg', 'spfdg');
    const crs = can('bfgg', 'bfdg'), ttg = can('jqgg', 'jqdg'), hafu = can('hcgg', 'hcdg');
    const pools = [];
    for (const [code, flag, close] of [['HAD', had, end], ['HHAD', hhad, end], ['CRS', crs, end], ['TTG', ttg, end], ['HAFU', hafu, end]]) {
      if (!flag.allUp && !flag.single) continue;
      const closeAt = Date.parse(String(close).replace(' ', 'T') + '+08:00');
      pools.push({ poolCode: code, poolStatus: 'Selling', bettingAllUp: flag.allUp ? 1 : 0, bettingSingle: flag.single ? 1 : 0,
        poolCloseDate: Number.isFinite(closeAt) ? close.substring(0, 10) : '', poolCloseTime: Number.isFinite(closeAt) ? close.substring(11, 19) : '' });
    }
    rows.set(id, {
      matchId: id, matchNumStr: attr(tag, 'matchnum'), homeTeamAbbName: attr(tag, 'homesxname'), awayTeamAbbName: attr(tag, 'awaysxname'),
      homeTeamAllName: attr(tag, 'homesxname'), awayTeamAllName: attr(tag, 'awaysxname'), leagueAbbName: attr(tag, 'simpleleague'),
      matchDate: date, matchTime: time.length === 5 ? time + ':00' : time, businessDate: date,
      matchStatus: Date.parse(String(end).replace(' ', 'T') + '+08:00') > now ? 'Selling' : 'SoldOut',
      isHide: attr(tag, 'isshow') !== '1' || attr(tag, 'isend') === '1', __source: THIRD_PARTY_SOURCE,
      had: {}, hhad: { goalLine: attr(tag, 'rangqiu') }, crs: {}, ttg: {}, hafu: {}, poolList: pools
    });
    const match = rows.get(id);
    if (kind === 'base') {
      match.had = { ...match.had, ...buttons(section(row, 'itm-rangB1'), 'nspf', hadCode) };
      match.hhad = { ...match.hhad, ...buttons(section(row, 'itm-rangB2'), 'spf', hadCode) };
    } else if (kind === 'crs') match.crs = buttons(row, 'bf', crsCode);
    else if (kind === 'ttg') match.ttg = buttons(row, 'jqs', value => /^[0-7]$/.test(value) ? 's' + value : null);
    else if (kind === 'hafu') match.hafu = buttons(row, 'bqc', hafuCode);
  }
  return rows;
}
export async function thirdPartyFootballData() {
  const now = Date.now();
  const [basePage, ...otherPages] = await Promise.all(FEEDS.map(([url]) => downloadPage(url)));
  const base = parsePage(basePage, 'base', now);
  if (base.size === 0 && /class="nodata-txt">\s*暂无赛事信息\s*</.test(basePage)) {
    return { value: { matchInfoList: [] }, source: THIRD_PARTY_SOURCE, fetchedAt: now };
  }
  if (base.size === 0) throw Error('第三方赛单格式无法识别');
  const parsed = otherPages.map((html, index) => parsePage(html, FEEDS[index + 1][1], now));
  for (const [id, match] of base) {
    parsed.forEach((other, index) => {
      const row = other.get(id);
      if (!row) return;
      const kind = FEEDS[index + 1][1];
      if (kind === 'crs') match.crs = row.crs;
      else if (kind === 'ttg') match.ttg = row.ttg;
      else if (kind === 'hafu') match.hafu = row.hafu;
    });
  }
  const updateAt = new Date(now + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ');
  for (const match of base.values()) {
    for (const market of ['had', 'hhad', 'crs', 'ttg', 'hafu']) {
      if (!Object.keys(match[market]).length) continue;
      match[market].updateDate = updateAt.slice(0, 10);
      match[market].updateTime = updateAt.slice(11);
    }
  }
  const list = [...base.values()].sort((a, b) => String(a.matchNumStr).localeCompare(String(b.matchNumStr)));
  const byDate = new Map();
  for (const match of list) {
    if (!byDate.has(match.businessDate)) byDate.set(match.businessDate, []);
    byDate.get(match.businessDate).push(match);
  }
  const total = list.filter(m => Object.keys(m.had).length || Object.keys(m.hhad).length || Object.keys(m.crs).length || Object.keys(m.ttg).length || Object.keys(m.hafu).length).length;
  if (!total) throw Error('第三方赛单未取得可用比赛');
  return { value: { matchInfoList: [...byDate].map(([businessDate, subMatchList]) => ({ businessDate, subMatchList })) },
    source: THIRD_PARTY_SOURCE, fetchedAt: now, lastUpdateTime: new Date(now).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) };
}
