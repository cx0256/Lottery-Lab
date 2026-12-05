import test from 'node:test';
import assert from 'node:assert/strict';
import { thirdPartyFootballData, THIRD_PARTY_SOURCE } from '../third-party-feed.mjs';
import { GB_ROWS } from '../gb2312.mjs';

function gbkBytes(value) {
  const out = [];
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (code < 0x80) { out.push(code); continue; }
    let found = false;
    for (const [row, chars] of Object.entries(GB_ROWS)) {
      const index = chars.indexOf(ch);
      if (index >= 0) { out.push(parseInt(row, 16), 0xA1 + index); found = true; break; }
    }
    if (!found) out.push(0x3F);
  }
  return Uint8Array.from(out);
}

const row = (id, num, extra) => `<tr class="bet-tb-tr" data-fixtureid="${id}" data-id="${id}" data-homesxname="Home${id}" data-awaysxname="Away${id}" data-matchdate="2099-01-01" data-matchtime="18:00" data-rangqiu="-1" data-simpleleague="League" data-matchnum="${num}" data-buyendtime="2099-01-01 18:00:00" data-isactive="1" data-isshow="1" data-isend="0" data-subactive="nspfgg:1,nspfdg:0,spfgg:1,spfdg:1,bfgg:1,bfdg:0,jqgg:1,jqdg:0,hcgg:1,hcdg:0">${extra}</tr>`;
const btn = (type, value, sp) => `<p class="betbtn" data-type="${type}" data-value="${value}" data-sp="${sp}">${sp}</p>`;
const page = rows => `<html><body><table><tbody>${rows.join('')}</tbody></table></body></html>`;

test('third-party feed parses real SP for all five markets without inventing values', async () => {
  const base = page([
    row('101', '周二001', `<div class="betbtn-row itm-rangB1">${btn('nspf', '3', '2.10')}${btn('nspf', '1', '3.20')}${btn('nspf', '0', '4.30')}</div><div class="betbtn-row itm-rangB2">${btn('spf', '3', '3.10')}${btn('spf', '1', '3.30')}${btn('spf', '0', '2.20')}</div>`),
    row('102', '周二002', `<div class="betbtn-row itm-rangB1"></div><div class="betbtn-row itm-rangB2">${btn('spf', '3', '1.80')}</div>`)
  ]);
  const crs = page([row('101', '周二001', btn('bf', '1:0', '9.50') + btn('bf', '胜其它', '30.00')), row('102', '周二002', btn('bf', '0:0', '12.00'))]);
  const ttg = page([row('101', '周二001', btn('jqs', '0', '100.00') + btn('jqs', '7', '2.00')), row('102', '周二002', btn('jqs', '1', '8.00'))]);
  const hafu = page([row('101', '周二001', btn('bqc', '3-3', '4.00') + btn('bqc', '0-0', '9.00')), row('102', '周二002', btn('bqc', '1-1', '5.00'))]);
  const pages = new Map([
    ['https://trade.500.com/jczq/', base],
    ['https://trade.500.com/jczq/?playid=271&g=2', crs],
    ['https://trade.500.com/jczq/?playid=270&g=2', ttg],
    ['https://trade.500.com/jczq/?playid=272&g=2', hafu]
  ]);
  const original = globalThis.fetch;
  globalThis.fetch = async url => {
    const body = pages.get(String(url));
    if (!body) throw Error('unexpected url ' + url);
    return { ok: true, status: 200, arrayBuffer: async () => gbkBytes(body).buffer };
  };
  try {
    const feed = await thirdPartyFootballData();
    const list = feed.value.matchInfoList.flatMap(g => g.subMatchList);
    assert.equal(feed.source, THIRD_PARTY_SOURCE);
    assert.equal(list.length, 2);
    const first = list.find(m => m.matchId === '101');
    assert.equal(first.had.h, 2.1);
    assert.equal(first.had.d, 3.2);
    assert.equal(first.had.a, 4.3);
    assert.equal(first.hhad.goalLine, '-1');
    assert.equal(first.hhad.h, 3.1);
    assert.equal(first.crs.s01s00, 9.5);
    assert.equal(first.crs.s1sh, 30);
    assert.equal(first.ttg.s0, 100);
    assert.equal(first.ttg.s7, 2);
    assert.equal(first.hafu.hh, 4);
    assert.equal(first.hafu.aa, 9);
    assert.equal(first.had.updateDate.length, 10);
    const hadPool = first.poolList.find(p => p.poolCode === 'HAD');
    assert.equal(hadPool.bettingAllUp, 1);
    assert.equal(hadPool.bettingSingle, 0);
    const hhadPool = first.poolList.find(p => p.poolCode === 'HHAD');
    assert.equal(hhadPool.bettingSingle, 1);
    const second = list.find(m => m.matchId === '102');
    assert.equal(Object.keys(second.had).length, 0);
    assert.equal(second.hhad.h, 1.8);
    assert.equal(second.crs.s00s00, 12);
    assert.equal(second.hafu.dd, 5);
  } finally { globalThis.fetch = original; }
});
