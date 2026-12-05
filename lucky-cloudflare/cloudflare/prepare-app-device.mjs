import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import {request} from './verify-live.mjs';
const origin=process.argv[2];
const secrets=JSON.parse(await fs.readFile(new URL('./private/app-secrets.json',import.meta.url),'utf8'));
const login=await request('/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:secrets.APP_PASSWORD})});
assert.equal(login.status,303);
const cookie=login.headers.get('Set-Cookie').split(';')[0];
const issue=await request('/cloud-device-issue',{method:'POST',headers:{Origin:origin,Cookie:cookie}});
assert.equal(issue.status,200);const {token}=await issue.json();
for(const next of ['/','/ai.html','/football-review.html']){
  // Deliberately send no cookie: each entry must recover without a password.
  const result=await request('/activate?next='+encodeURIComponent(next),{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token})});
  assert.equal(result.status,200);const restored=result.headers.get('Set-Cookie').split(';')[0];
  assert.equal((await request(next,{headers:{Cookie:restored}})).status,200);
}
await fs.mkdir(new URL('./private', import.meta.url), { recursive: true });
await fs.writeFile(new URL('./private/device-token.txt', import.meta.url), token + '\n', { mode: 0o600 });
console.log('Verified all three app entries with fresh sessions; 64-hex device token saved to cloudflare/private/device-token.txt (paste into Lottery Lab -> Settings -> Cloudflare Cloud Sync).');

