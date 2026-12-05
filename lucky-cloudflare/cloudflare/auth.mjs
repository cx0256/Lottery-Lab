const encoder = new TextEncoder();
const cookieName = '__Host-pocket-session';
const sessionSeconds = 5 * 365 * 86400;
function bytes(value) { return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)); }
function base64(value) { return btoa(String.fromCharCode(...new Uint8Array(value))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
async function key(secret) { return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']); }
async function sign(value, secret) { return base64(await crypto.subtle.sign('HMAC', await key(secret), encoder.encode(value))); }
export async function activationHash(value) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))), b => b.toString(16).padStart(2, '0')).join(''); }
async function session(url, env) { const expiry=String(Date.now()+sessionSeconds*1000),signature=await sign(url.origin+':'+expiry,env.APP_SESSION_SECRET);return `${cookieName}=${expiry}.${signature}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${sessionSeconds}`; }
async function passwordMatches(input, expected) {
  const digest = value => crypto.subtle.digest('SHA-256', encoder.encode(value));
  const [a, b] = await Promise.all([digest(input), digest(expected)]);
  return new Uint8Array(a).reduce((difference, value, index) => difference | value ^ new Uint8Array(b)[index], 0) === 0;
}
function response(body, status = 200, headers = {}) {
  return new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'", ...headers } });
}
const loginForm = "<form method=\"post\" action=\"/login\"><label for=\"password\">访问密码</label><input id=\"password\" name=\"password\" type=\"password\" autocomplete=\"current-password\" maxlength=\"256\" required autofocus><button type=\"submit\">进入选号簿</button></form>";
const loginPage = (message, allowPassword = true) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#f5f6fa"><title>登录 · 选号簿</title><style>:root{--bg:#f5f6fa;--surface:#fff;--ink:#16181f;--muted:#8a90a0;--line:#e6e8ef;--brand:#5457d6;--brand2:#7a3fe0;--tint:#eeeffc;--accent:#f2603c}@media (prefers-color-scheme:dark){:root{--bg:#0b0d12;--surface:#151922;--ink:#f2f4f8;--muted:#7b8394;--line:#272d3a;--brand:#7b7ef0;--brand2:#9a6bf0;--tint:#222441;--accent:#ff8256}}*{box-sizing:border-box}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;background:var(--bg);background-image:radial-gradient(90% 42% at 100% -8%,var(--tint),transparent 70%),radial-gradient(70% 34% at 0% 4%,rgba(242,96,60,.08),transparent 68%);color:var(--ink);font:15px/1.55 "PingFang SC","Microsoft YaHei",system-ui,sans-serif;-webkit-font-smoothing:antialiased}main{width:100%;max-width:380px}.mark{display:grid;place-items:center;width:48px;height:48px;border-radius:15px;background:linear-gradient(135deg,var(--brand),var(--brand2));color:#fff;font-size:23px;font-weight:800;box-shadow:0 10px 24px -10px rgba(84,87,214,.7)}h1{font-size:25px;font-weight:750;margin:18px 0 6px;letter-spacing:-.02em}.lead{color:var(--muted);font-size:13px;line-height:1.6;margin:0 0 22px}form,.panel{background:var(--surface);border:1px solid var(--line);border-radius:20px;padding:20px;box-shadow:0 2px 6px rgba(20,23,32,.05),0 12px 28px -12px rgba(20,23,32,.16)}label{display:block;font-size:12px;font-weight:600;color:var(--ink);margin-bottom:7px}input{width:100%;min-height:46px;padding:10px 13px;border:1px solid var(--line);border-radius:11px;font:inherit;background:var(--bg);color:var(--ink)}input:focus{outline:none;border-color:var(--brand);box-shadow:0 0 0 4px rgba(84,87,214,.22)}button{width:100%;min-height:46px;margin-top:14px;border:0;border-radius:11px;background:linear-gradient(135deg,var(--brand),var(--brand2));color:#fff;font:inherit;font-weight:650;cursor:pointer;box-shadow:0 8px 20px -6px rgba(84,87,214,.5);transition:filter .16s}button:hover{filter:brightness(1.06)}.error{margin:0 0 12px;padding:10px 12px;border-radius:10px;background:rgba(242,96,60,.12);color:var(--accent);font-size:13px}.panel p{margin:0;font-size:13px;color:var(--muted);line-height:1.65}.foot{margin:20px 0 0;text-align:center;font-size:11px;color:var(--muted);line-height:1.6}</style></head><body><main><div class="mark" aria-hidden="true">8</div><h1>选号簿</h1><p class="lead">登录后查看保存的方案、AI 预测与赛后复盘。</p>${message ? '<p class="error">' + message + '</p>' : ''}${allowPassword ? loginForm : '<div class="panel"><p>首次使用此浏览器时，请打开一次性启用链接。</p></div>'}<p class="foot">记录同步在云端 · 理性购彩，量力而行</p></main></body></html>`;
const passwordLoginEnabled = env => env.APP_PASSWORD_LOGIN !== 'disabled';
export async function authenticated(request, env) {
  if (String(env.APP_SESSION_SECRET || '').length < 32) return false;
  const raw = request.headers.get('Cookie')?.split(';').map(s => s.trim()).find(s => s.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  if (!raw || raw.length > 256) return false;
  try {
    const [expiry, signature, extra] = raw.split('.');
    if (extra || !/^\d+$/.test(expiry) || Number(expiry) <= Date.now() || Number(expiry) > Date.now() + sessionSeconds * 1000) return false;
    return await crypto.subtle.verify('HMAC', await key(env.APP_SESSION_SECRET), bytes(signature), encoder.encode(new URL(request.url).origin + ':' + expiry));
  } catch { return false; }
}
export async function authGate(request, env) {
  if (String(env.APP_SESSION_SECRET || '').length < 32 || (passwordLoginEnabled(env) && String(env.APP_PASSWORD || '').length < 16) || !env.DB) return response('站点初始化尚未完成，暂不开放访问。', 503);
  const url = new URL(request.url);
  if(url.pathname==='/activate'){
    const next=['/','/ai.html','/football-review.html'].includes(url.searchParams.get('next'))?url.searchParams.get('next'):'/';
    if(request.method==='GET'){
      if(await authenticated(request,env))return response('',303,{Location:next, 'Set-Cookie':await session(url,env)});
      return response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>正在启用选号簿</title><style>body{margin:0;min-height:100dvh;display:grid;place-content:center;padding:24px;text-align:center;background:#f5f6fa;color:#16181f;font:15px/1.6 "PingFang SC","Microsoft YaHei",system-ui,sans-serif}h2{font-size:19px;margin:0 0 8px}p{color:#8a90a0;line-height:1.65;font-size:13px;margin:0}@media (prefers-color-scheme:dark){body{background:#0b0d12;color:#f2f4f8}p{color:#7b8394}}</style><h2>正在启用选号簿</h2><p id="message">请稍候，完成后会自动进入。</p><script>const token=location.hash.slice(1);const next=${JSON.stringify(next)};const passwordLogin=${passwordLoginEnabled(env)};history.replaceState(null,'','/activate');const fail=msg=>{const m=document.getElementById('message');m.textContent=msg+(passwordLogin?'可以改用访问密码登录。':'请使用新的启用链接。');if(!passwordLogin)return;const a=document.createElement('a');a.href='/login';a.textContent='前往密码登录';a.style.cssText='display:inline-block;margin-top:18px;padding:12px 22px;border-radius:10px;background:linear-gradient(135deg,#5457d6,#7a3fe0);color:#fff;text-decoration:none;font-size:14px;font-weight:600';m.after(a);};if(!/^[a-f0-9]{64}$/.test(token))fail('激活信息无效，');else fetch('/activate?next='+encodeURIComponent(next),{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token})}).then(r=>{if(r.ok)location.replace(next);else throw Error()}).catch(()=>fail('激活已失效或连接中断，'));</script></html>`,200,{'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'"});
    }
    if(request.method!=='POST'||request.headers.get('Origin')!==url.origin)return response('请求来源无效',403);
    if(!(request.headers.get('Content-Type')||'').startsWith('application/x-www-form-urlencoded'))return response('',415);
    const raw=await request.text();if(raw.length>256)return response('',413);
    const token=new URLSearchParams(raw).get('token')||'';if(!/^[a-f0-9]{64}$/.test(token))return response('',400);
    const device=await env.DB.prepare('SELECT value FROM ai_state WHERE key=?').bind('device:'+await activationHash(token)).first();
    if(device&&Number(device.value)>Date.now())return response('',200,{'Set-Cookie':await session(url,env)});
    const used=await env.DB.prepare('DELETE FROM ai_state WHERE key = ? AND CAST(value AS INTEGER) > ? RETURNING key').bind('activation:'+await activationHash(token),Date.now()).first();
    if(!used)return response('激活已失效',410);
    return response('',200,{'Set-Cookie':await session(url,env)});
  }
  if (url.pathname === '/logout' && request.method === 'POST') {
    if (request.headers.get('Origin') !== url.origin) return response('请求来源无效', 403);
    return response('', 303, { Location: '/login', 'Set-Cookie': `${cookieName}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0`, 'Clear-Site-Data': '"cache", "storage"' });
  }
  if (url.pathname === '/login') {
    if (request.method === 'GET') {
      if (await authenticated(request, env)) return response('', 303, { Location: '/' });
      return response(loginPage('', passwordLoginEnabled(env)));
    }
    if (request.method !== 'POST' || !passwordLoginEnabled(env)) return response('', 405);
    if (request.headers.get('Origin') !== url.origin) return response('请求来源无效', 403);
    if (!(request.headers.get('Content-Type') || '').startsWith('application/x-www-form-urlencoded')) return response('', 415);
    const reader = request.body?.getReader(); let raw = '', length = 0;
    if (reader) try { for (;;) { const { done, value } = await reader.read(); if (done) break; length += value.length; if (length > 2048) { await reader.cancel(); return response('请求过大', 413); } raw += new TextDecoder().decode(value); } } finally { reader.releaseLock(); }
    const window = Math.floor(Date.now() / 600000);
    const bucket = await sign((request.headers.get('CF-Connecting-IP') || 'unknown') + ':' + window, env.APP_SESSION_SECRET);
    const attempt = await env.DB.prepare('INSERT INTO login_attempts (bucket,attempts,expires_at) VALUES (?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 RETURNING attempts').bind(bucket, (window + 1) * 600000).first();
    if (attempt.attempts > 10) return response(loginPage('尝试次数较多，请10分钟后重试。'), 429, { 'Retry-After': '600' });
    const password = new URLSearchParams(raw).get('password') || '';
    if (password.length > 256 || !await passwordMatches(password, env.APP_PASSWORD)) return response(loginPage('密码不正确，请重试。'), 401);
    return response('', 303, { Location: '/', 'Set-Cookie': await session(url,env) });
  }
  if (await authenticated(request, env)) return null;
  const isPage = request.headers.get('Accept')?.includes('text/html') || url.pathname === '/' || url.pathname.endsWith('.html');
  return isPage ? response('', 303, { Location: '/login' }) : Response.json({ error: '登录已过期，请重新登录', loginUrl: '/login' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
}
