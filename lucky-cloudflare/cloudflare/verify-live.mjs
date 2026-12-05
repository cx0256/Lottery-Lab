import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';
const origin = process.argv[2];
if(!origin||!/^https:\/\/[^/]+$/.test(origin))throw Error('请传入部署后的 HTTPS 站点地址');
const secrets=JSON.parse(await fs.readFile(new URL('./private/app-secrets.json',import.meta.url),'utf8'));
const report={url:origin,at:new Date().toISOString(),checks:[]};
export async function request(path,options={}){
  // Use the operating system's normal network route, including its configured proxy.
  const config=['url = '+JSON.stringify(origin+path),'request = '+JSON.stringify(options.method||'GET'),'silent','show-error','include','max-time = 30','retry = 2','retry-all-errors','retry-delay = 1'];
  for(const[name,value]of Object.entries(options.headers||{}))config.push('header = '+JSON.stringify(name+': '+value));
  if(options.body!==undefined)config.push('data = '+JSON.stringify(String(options.body)));
  const output=await new Promise((resolve,reject)=>{
    const child=execFile('curl.exe',['--config','-'],{encoding:'utf8',maxBuffer:8*1024*1024,windowsHide:true},(error,stdout)=>error?reject(error):resolve(stdout));
    child.stdin.end(config.join('\n')+'\n');
  });
  const blocks=[...output.matchAll(/HTTP\/(?:1\.[01]|2|3) \d{3}[^\r\n]*\r?\n/g)];
  let rest=output.slice(blocks.at(-1)?.index||0),head;
  do{const separator=rest.indexOf('\r\n\r\n')>=0?'\r\n\r\n':'\n\n';const offset=rest.indexOf(separator);if(offset<0)throw Error('网络响应格式无效');head=rest.slice(0,offset);rest=rest.slice(offset+separator.length);}while(rest.startsWith('HTTP/'));
  const lines=head.split(/\r?\n/),status=Number(lines.shift().split(' ')[1]),headers=new Headers();
  for(const line of lines){const index=line.indexOf(':');if(index>0)headers.append(line.slice(0,index),line.slice(index+1).trim())}
  return new Response([204,205,304].includes(status)?null:rest,{status,headers});
}
export async function verifyLive(){
let response=await request('/football-backup');assert.equal(response.status,401);report.checks.push({name:'未登录无法下载记录',ok:true});
response=await request('/login');assert.equal(response.status,200);assert.match(await response.text(),/我的选号簿/);report.checks.push({name:'登录页可访问',ok:true});
response=await request('/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password:secrets.APP_PASSWORD})});
assert.equal(response.status,303);const cookie=response.headers.get('Set-Cookie')?.split(';')[0];assert.ok(cookie);report.checks.push({name:'独立密码登录',ok:true});
for(const path of ['/','/ai.html','/football-review.html','/session.js','/ai-status','/football-storage','/football-backup','/cloud-backups']){
  response=await request(path,{headers:{Cookie:cookie}});assert.equal(response.status,200,path);
  if(path==='/ai-status'){const data=await response.json();assert.equal(data.storageReady,true);report.providers=data.providers.length;}
  report.checks.push({name:path,ok:true});
}
for(const path of ['/football-feed','/current','/recent','/cloud-diagnostics']){
    try{response=await request(path,{headers:{Cookie:cookie}});const raw=await response.text();let data;try{data=JSON.parse(raw)}catch{report.checks.push({name:path,ok:false,status:response.status,contentType:response.headers.get('Content-Type'),preview:raw.slice(0,160)});continue}if(path==='/cloud-diagnostics')report.diagnostics=data;report.checks.push({name:path,ok:response.ok,status:response.status,source:data.source||null,issue:data.issue||null,matchGroups:data.value?.matchInfoList?.length||null,draws:data.result?.length||null});}
  catch(error){report.checks.push({name:path,ok:false,error:error.name})}
}
await fs.writeFile(new URL('./private/live-checks.json',import.meta.url),JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
}
if(import.meta.url===pathToFileURL(process.argv[1]).href)await verifyLive();
