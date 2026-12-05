import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { authGate, authenticated } from '../cloudflare/auth.mjs';
import { handleAIRequest } from '../api-service.mjs';
import worker, { runSchedule } from '../cloudflare/worker.mjs';

function environment() {
  const sqlite = new DatabaseSync(':memory:');
  for (const name of fs.readdirSync('drizzle').filter(n => n.endsWith('.sql')).sort()) sqlite.exec(fs.readFileSync('drizzle/' + name, 'utf8'));
  const DB = { prepare(sql) { let values = []; return { bind(...args) { values = args; return this; }, async first() { return sqlite.prepare(sql).get(...values) || null; }, async all() { return { results: sqlite.prepare(sql).all(...values) }; }, async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...values).changes) } }; } }; } };
  const sent = [];
  return { DB, sqlite, sent, AI_QUEUE: { async send(body) { sent.push(body); } }, APP_PASSWORD: 'test-password-long-enough-only', APP_SESSION_SECRET: 'test-session-secret-at-least-32-characters', AI_CONFIG_SECRET: 'test-config-secret-at-least-32-characters' };
}
const origin = 'https://pocket.example';
function login(password) { return new Request(origin + '/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ password }) }); }
async function cookie(env) { return (await authGate(login(env.APP_PASSWORD), env)).headers.get('Set-Cookie').split(';')[0]; }
async function put(env, name, value, at = Date.now()) { await env.DB.prepare('INSERT INTO ai_state VALUES (?,?,?)').bind(name, JSON.stringify(value), at).run(); }

test('private records and settings cannot be read without a session; missing secrets fail closed', async () => {
  const env = environment();
  for (const path of ['/ai-config', '/football-backup', '/happy8-records', '/happy8-records/save']) assert.equal((await worker.fetch(new Request(origin + path), env, {})).status, 401);
  assert.equal((await authGate(new Request(origin + '/'), { ...env, APP_PASSWORD: '' })).status, 503);
  assert.equal((await authGate(new Request(origin + '/'), env)).headers.get('Location'), '/login');
  env.sqlite.close();
});
test('login uses protected cookies, rejects cross-origin requests and invalidates forged or revoked sessions', async () => {
  const env = environment(), session = await cookie(env);
  const request = new Request(origin + '/', { headers: { Cookie: session } });
  assert.equal(await authenticated(request, env), true);
  assert.equal(await authGate(request, env), null);
  assert.equal(await authenticated(new Request(origin + '/', { headers: { Cookie: session + 'forged' } }), env), false);
  assert.equal(await authenticated(request, { ...env, APP_SESSION_SECRET: env.APP_SESSION_SECRET + 'changed' }), false);
  const cross = login(env.APP_PASSWORD); cross.headers.set('Origin', 'https://another.example');
  assert.equal((await authGate(cross, env)).status, 403);
  const logout = await authGate(new Request(origin + '/logout', { method: 'POST', headers: { Origin: origin, Cookie: session } }), env);
  assert.match(logout.headers.get('Set-Cookie'), /Max-Age=0/);
  assert.match(logout.headers.get('Clear-Site-Data'), /storage/);
  env.sqlite.close();
});
test('password attempts have a durable limit across requests', async () => {
  const env = environment();
  for (let i = 0; i < 10; i++) assert.equal((await authGate(login('wrong'), env)).status, 401);
  assert.equal((await authGate(login(env.APP_PASSWORD), env)).status, 429);
  env.sqlite.close();
});
test('device activation is one-time and does not expose private records to other visitors', async () => {
  const env=environment(),admin=await cookie(env);
  const issue=await worker.fetch(new Request(origin+'/cloud-activate-issue',{method:'POST',headers:{Origin:origin,Cookie:admin}}),env,{});
  assert.equal(issue.status,200);const {token}=await issue.json();assert.match(token,/^[a-f0-9]{64}$/);
  const activate=()=>new Request(origin+'/activate',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token})});
  const result=await authGate(activate(),env);assert.equal(result.status,200);
  const activated=result.headers.get('Set-Cookie').split(';')[0];assert.equal(await authenticated(new Request(origin+'/',{headers:{Cookie:activated}}),env),true);
  assert.equal((await authGate(activate(),env)).status,410);
  assert.equal((await worker.fetch(new Request(origin+'/football-backup'),env,{})).status,401);
  env.sqlite.close();
});
test('passwordless deployment rejects password entry and accepts one-time links and existing sessions', async () => {
  const env = environment();
  const existingSession = await cookie(env);
  const passwordless = { ...env, APP_PASSWORD_LOGIN: 'disabled', APP_PASSWORD: '' };
  const makeRequest = (path, headers) => new Request(origin + path, { headers });
  const page = await authGate(makeRequest('/login'), passwordless);
  assert.match(await page.text(), /一次性启用链接/);
  assert.equal((await authGate(login(env.APP_PASSWORD), passwordless)).status, 405);
  assert.equal(await authGate(makeRequest('/', { Cookie: existingSession }), passwordless), null);
  const issue = await worker.fetch(new Request(origin + '/cloud-activate-issue', {
    method: 'POST', headers: { Origin: origin, Cookie: existingSession }
  }), passwordless, {});
  assert.equal(issue.status, 200);
  const { token } = await issue.json();
  const activate = await authGate(new Request(origin + '/activate', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token })
  }), passwordless);
  assert.equal(activate.status, 200);
  const activatedSession = activate.headers.get('Set-Cookie').split(';')[0];
  assert.equal(await authGate(makeRequest('/', { Cookie: activatedSession }), passwordless), null);
  assert.equal((await worker.fetch(makeRequest('/happy8-records'), passwordless, {})).status, 401);
  env.sqlite.close();
});

test('app credentials restore sessions on every entry while anonymous visitors remain blocked', async () => {
  const env=environment(),admin=await cookie(env);
  const issued=await worker.fetch(new Request(origin+'/cloud-device-issue',{method:'POST',headers:{Origin:origin,Cookie:admin}}),env,{});
  assert.equal(issued.status,200);const {token}=await issued.json();
  for(let i=0;i<3;i++){
    const result=await authGate(new Request(origin+'/activate',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token})}),env);
    assert.equal(result.status,200);const session=result.headers.get('Set-Cookie').split(';')[0];
    const entered=await authGate(new Request(origin+'/activate?next=/ai.html',{headers:{Cookie:session}}),env);
    assert.equal(entered.headers.get('Location'),'/ai.html');
    assert.equal((await authGate(new Request(origin+'/login',{headers:{Cookie:session}}),env)).headers.get('Location'),'/');
  }
  const page=await authGate(new Request(origin+'/activate?next=https://evil.example'),env);
  assert.match(await page.text(),/const next="\/"/);
  assert.equal((await worker.fetch(new Request(origin+'/football-backup'),env,{})).status,401);
  env.sqlite.prepare("DELETE FROM ai_state WHERE key LIKE 'device:%'").run();
  assert.equal((await authGate(new Request(origin+'/activate',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token})}),env)).status,410);
  env.sqlite.close();
});

test('saving a single Happy Eight draft returns the record and creates exactly one backup on retry', async () => {
  const env = environment();
  const bet = {id:crypto.randomUUID(),issue:null,draft:true,rows:[[1,2,3,4,5,6,7,8,9,10]],time:Date.now()};
  const save = () => handleAIRequest(new Request(origin+'/happy8-records/save',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({bet})
  }),env,null,'',null,{internal:true});
  for(let attempt=0;attempt<2;attempt++){
    const response=await save();
    assert.equal(response.status,200);
    assert.deepEqual(await response.json(),{bet});
  }
  const backups=env.sqlite.prepare("SELECT value FROM ai_state WHERE key LIKE 'happy8-backup:%'").all();
  assert.equal(backups.length,1);
  assert.deepEqual(JSON.parse(backups[0].value).record,bet);
  env.sqlite.close();
});
test('queued work is dispatched without waiting for the remote model; cancelled messages do not run', async () => {
  const env = environment(), session = await cookie(env), id = crypto.randomUUID();
  await put(env, 'job:' + id, { id, status: 'queued', fixtures: [], events: [] });
  const response = await worker.fetch(new Request(origin + '/ai-jobs/' + id + '/run', { method: 'POST', headers: { Origin: origin, Cookie: session } }), env, {});
  assert.equal(response.status, 200); assert.equal(env.sent[0].jobId, id);
  env.sqlite.prepare('UPDATE ai_state SET value=? WHERE key=?').run(JSON.stringify({ id, status: 'cancelled' }), 'job:' + id);
  let acknowledged = false;
  await worker.queue({ messages: [{ body: { jobId: id }, ack() { acknowledged = true; } }] }, env);
  assert.equal(acknowledged, true);
  env.sqlite.close();
});
test('scheduler recovers missed dispatch but never automatically repeats a timed-out paid stage', async () => {
  const env = environment(), queuedId = crypto.randomUUID(), runningId = crypto.randomUUID();
  await put(env, 'job:' + queuedId, { id: queuedId, status: 'queued' });
  await put(env, 'job:' + runningId, { id: runningId, status: 'running' }, Date.now() - 17 * 60000);
  await runSchedule({ cron: '*/5 * * * *' }, env);
  assert.deepEqual(env.sent, [{ jobId: queuedId }]);
  assert.equal(JSON.parse(env.sqlite.prepare('SELECT value FROM ai_state WHERE key=?').get('job:' + runningId).value).status, 'interrupted');
  env.sqlite.close();
});
test('daily schedule creates a bounded snapshot excluding model-provider keys', async () => {
  const env = environment();
  await put(env, 'provider:private-test', { apiKey: 'must-never-be-exported' });
  await put(env, 'daily-backup:old', {}, Date.now() - 15 * 86400000);
  await runSchedule({ cron: '30 0 * * *', scheduledTime: Date.now() }, env);
  const backups = env.sqlite.prepare("SELECT value FROM ai_state WHERE key LIKE 'daily-backup:%'").all();
  assert.equal(backups.length, 1); assert.equal(backups[0].value.includes('must-never-be-exported'), false);
  assert.equal(JSON.parse(backups[0].value).format, 'football-pocket-backup');
  env.sqlite.close();
});
test('prediction resumes from persisted evidence and model checkpoints without repeating model calls', async () => {
  const env = environment();
  const fixtures = [1, 2].map(id => ({ matchId: id, matchNumStr: '周一00' + id, homeTeamAbbName: '主队' + id, awayTeamAbbName: '客队' + id, matchDate: '2099-01-01', matchTime: '20:00:00', matchStatus: 'Selling', hhad: { goalLine: '-1' } }));
  const feed = async () => ({ value: { matchInfoList: [{ subMatchList: fixtures }] } });
  const call = async (path, body) => handleAIRequest(new Request(origin + path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), env, feed, '测试方法', async () => [], { internal: true, staged: true });
  const provider = await (await call('/ai-providers', { name: '测试API', protocol: 'chat-completions', baseUrl: 'https://models.example/v1', apiKey: 'mock-key-only', models: [{ id: 'test-model' }], searchMode: 'external' })).json();
  await call('/ai-settings', { search: { baseUrl: 'https://search.example', apiKey: 'mock-search-only' } });
  const created = await (await call('/ai-jobs', { providerId: provider.id, modelId: 'test-model', matchIds: ['1', '2'] })).json();
  assert.equal(created.status, 'queued');
  const nativeFetch = globalThis.fetch; let searches = 0, models = 0;
  globalThis.fetch = async (url) => {
    if (String(url).startsWith('https://search.example/')) { searches++; return Response.json({ results: [{ url: 'https://sources.example/report', title: '测试资料', raw_content: '公开正文仅用于接口测试。'.repeat(80) }] }); }
    if (String(url).startsWith('https://models.example/')) { models++; return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ summary: '测试：资料不足不推荐', matches: fixtures.map(f => ({ matchId: String(f.matchId), sources: [], candidates: [], comparisons: [], gaps: ['测试缺口'], identityVerified: true })), gaps: [], recheck: [] }) } }] }); }
    throw Error('Unexpected external request');
  };
  try {
    const first = await (await call('/ai-jobs/' + created.id + '/run', {})).json();
    assert.equal(first.status, 'queued'); assert.equal(first.researchCheckpoint, undefined);
    const cutoff = first.startedAt;
    const second = await (await call('/ai-jobs/' + created.id + '/run', {})).json();
    assert.equal(second.status, 'queued'); assert.equal(second.startedAt, cutoff);
    const third = await (await call('/ai-jobs/' + created.id + '/run', {})).json();
    assert.equal(third.status, 'queued'); assert.equal(models, 1);
    const beforeFinal = await (await call('/ai-jobs/' + created.id + '/run', {})).json();
    assert.equal(beforeFinal.status, 'queued'); assert.equal(models, 1);
    const decisionStage = await (await call('/ai-jobs/' + created.id + '/run', {})).json();
    assert.equal(decisionStage.status, 'queued'); assert.equal(models, 1);
    const final = await (await call('/ai-jobs/' + created.id + '/run', {})).json();
    assert.equal(final.status, 'insufficient_data'); assert.equal(final.startedAt, cutoff);
    assert.equal(searches, 4); assert.equal(models, 1); assert.equal(final.researchCheckpoint, undefined);
    await call('/ai-jobs/' + created.id + '/run', {}); assert.equal(models, 1);
    const saved = JSON.parse(env.sqlite.prepare('SELECT value FROM ai_state WHERE key=?').get('job:' + created.id).value);
    assert.equal(saved.researchCheckpoint, undefined);
  } finally { globalThis.fetch = nativeFetch; env.sqlite.close(); }
});
