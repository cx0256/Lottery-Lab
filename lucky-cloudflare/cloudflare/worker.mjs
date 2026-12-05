import app, { backgroundAI } from '../dist/server/index.js';
import { authGate, activationHash } from './auth.mjs';

const internalOrigin = 'https://pocket-internal.invalid';
function internalRequest(path, method = 'GET') {
  return new Request(internalOrigin + path, { method, ...(method === 'POST' ? { headers: { 'Content-Type': 'application/json' }, body: '{}' } : {}) });
}
async function state(env, key) {
  const row = await env.DB.prepare('SELECT value FROM ai_state WHERE key=?').bind(key).first();
  return row ? JSON.parse(row.value) : null;
}
async function enqueue(env, id) {
  if (!env.AI_QUEUE) throw Error('后台任务队列尚未配置');
  await env.AI_QUEUE.send({ jobId: id });
}
function secure(response) {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'private, no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'same-origin');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
export default {
  async fetch(request, env, context) {
    try {
      const gate = await authGate(request, env);
      if (gate) return gate;
      const path = new URL(request.url).pathname;
      if(['/cloud-activate-issue','/cloud-device-issue'].includes(path)&&request.method==='POST'){
        if(request.headers.get('Origin')!==new URL(request.url).origin)return Response.json({error:'请求来源无效'},{status:403});
        const token=Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
        const device=path==='/cloud-device-issue';
        await env.DB.prepare('INSERT INTO ai_state (key,value,updated_at) VALUES (?,?,?)').bind((device?'device:':'activation:')+await activationHash(token),String(Date.now()+(device?5*365*86400000:30*60000)),Date.now()).run();
        return secure(Response.json({token}));
      }
      if(path==='/cloud-diagnostics'&&request.method==='GET'){
        const sources=[
          ['football-jc','https://webapi.sporttery.cn/gateway/jc/football/getMatchCalculatorV1.qry?channel=c&isFix=0','https://www.sporttery.cn/'],
          ['trade500-default','https://trade.500.com/jczq/','https://www.500.com/'],
          ['trade500-crs','https://trade.500.com/jczq/?playid=271&g=2','https://www.500.com/'],
          ['trade500-ttg','https://trade.500.com/jczq/?playid=270&g=2','https://www.500.com/'],
          ['trade500-hafu','https://trade.500.com/jczq/?playid=272&g=2','https://www.500.com/']
        ];
        return secure(Response.json(await Promise.all(sources.map(async([name,url,referer])=>{const at=Date.now();try{const r=await fetch(url,{headers:{Referer:referer,'User-Agent':'Mozilla/5.0',Accept:'*/*'},signal:AbortSignal.timeout(20000)}),raw=await r.text();return{name,status:r.status,type:r.headers.get('Content-Type'),milliseconds:Date.now()-at,bytes:raw.length,preview:raw.slice(0,160)}}catch(e){return{name,error:e.name,message:e.message,milliseconds:Date.now()-at}}}))));
      }
      if(path==='/cloud-status'&&request.method==='GET') return secure(Response.json(await state(env,'cloud-schedule-status')||{at:null}));
      if(path==='/cloud-maintenance'&&request.method==='POST'){
        if(request.headers.get('Origin')!==new URL(request.url).origin)return Response.json({error:'请求来源无效'},{status:403});
        await runSchedule({cron:'30 0 * * *',scheduledTime:Date.now()},env);
        return secure(Response.json(await state(env,'cloud-schedule-status')));
      }
      if(path==='/cloud-backups'&&request.method==='GET'){
        const rows=await env.DB.prepare("SELECT key,updated_at FROM ai_state WHERE key >= 'daily-backup:' AND key < 'daily-backup;' ORDER BY key DESC LIMIT 14").all();
        return secure(Response.json((rows.results||[]).map(row=>({date:row.key.slice('daily-backup:'.length),at:row.updated_at}))));
      }
      const daily=/^\/cloud-backups\/(20\d{2}-\d{2}-\d{2})$/.exec(path);
      if(daily&&request.method==='GET'){
        const row=await env.DB.prepare('SELECT value FROM ai_state WHERE key=?').bind('daily-backup:'+daily[1]).first();
        return secure(row?new Response(row.value,{headers:{'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="football-backup-'+daily[1]+'.json"'}}):Response.json({error:'该日快照不存在'},{status:404}));
      }
      // /run only schedules work; remote model calls run in the queue consumer.
      const run = /^\/ai-jobs\/([\da-f-]{36})\/run$/.exec(path);
      if (run && request.method === 'POST') {
        if (request.headers.get('Origin') !== new URL(request.url).origin) return Response.json({ error: '请求来源无效' }, { status: 403 });
        const result = await app.fetch(new Request(new URL('/ai-jobs/' + run[1], request.url)), env, context);
        if (result.ok) { const job = await result.clone().json(); if (job.status === 'queued') await enqueue(env, job.id); }
        return secure(result);
      }
      const result = await app.fetch(request, env, context);
      if (path === '/ai-jobs' && request.method === 'POST' && result.status === 202) {
        const job = await result.clone().json();
        try { await enqueue(env, job.id); } catch { /* Cron retries pending dispatch without re-running paid stages. */ }
      }
      return secure(result);
    } catch (error) {
      console.error('Cloud request failed:', error.name);
      return Response.json({ error: '服务暂时不可用，请稍后重试' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
  },
  async queue(batch, env) {
    for (const message of batch.messages) {
      const id = message.body?.jobId;
      if (!/^[\da-f-]{36}$/.test(id || '')) { message.ack(); continue; }
      const before = await state(env, 'job:' + id);
      if (before?.status !== 'queued') { message.ack(); continue; }
      const result = await backgroundAI(internalRequest('/ai-jobs/' + id + '/run', 'POST'), env);
      if (!result?.ok) throw Error('Background stage did not finish');
      const after = await state(env, 'job:' + id);
      if (after?.status === 'queued') {
        try { await enqueue(env, id); } catch { /* Scheduled recovery will dispatch this saved checkpoint. */ }
      }
      message.ack();
    }
  },
  async scheduled(controller, env, context) {
    context.waitUntil(runSchedule(controller, env));
  }
};

export async function runSchedule(controller, env) {
  await env.DB.prepare('DELETE FROM login_attempts WHERE expires_at < ?').bind(Date.now()).run();
  await env.DB.prepare("DELETE FROM ai_state WHERE key LIKE 'activation:%' AND CAST(value AS INTEGER) < ?").bind(Date.now()).run();
  const pending = await env.DB.prepare("SELECT key,value,updated_at FROM ai_state WHERE key >= 'job:' AND key < 'job;' ORDER BY updated_at DESC LIMIT 60").all();
  for (const row of pending.results || []) {
    const job = JSON.parse(row.value);
    if (job.status === 'queued') await enqueue(env, job.id);
    // A stage lost to a platform timeout must not silently repeat a paid model call.
    if (job.status === 'running' && Date.now() - row.updated_at > 16 * 60000) {
      job.status = 'interrupted'; job.finishedAt = Date.now(); job.message = '后台阶段中断，已保存此前进度；为避免重复计费，没有自动重试';
      await env.DB.prepare('UPDATE ai_state SET value=?,updated_at=? WHERE key=? AND value=?').bind(JSON.stringify(job), Date.now(), row.key, row.value).run();
    }
  }
  if (controller.cron !== '30 0 * * *') return;
  const result = await backgroundAI(internalRequest('/football-results/sync', 'POST'), env);
  const synced = result?.ok ? await result.json() : { error: '赛果同步未完成，记录仍然备份；可在页面重试同步' };
  const backup = await backgroundAI(internalRequest('/football-backup'), env);
  if (!backup?.ok) throw Error('Daily backup generation failed');
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(controller.scheduledTime || Date.now()));
  await env.DB.prepare('INSERT INTO ai_state (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at').bind('daily-backup:' + date, await backup.text(), Date.now()).run();
  await env.DB.prepare("DELETE FROM ai_state WHERE key LIKE 'daily-backup:%' AND updated_at < ?").bind(Date.now() - 14 * 86400000).run();
  await env.DB.prepare('INSERT INTO ai_state (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at').bind('cloud-schedule-status', JSON.stringify({ at: Date.now(), synced, backupDate: date, backupKind: 'same-database-snapshot', independentBackup: false }), Date.now()).run();
}
