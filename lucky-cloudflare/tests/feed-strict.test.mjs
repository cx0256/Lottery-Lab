import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleAIRequest } from '../api-service.mjs';

const origin='https://pocket.example';
function environment(){
  const sqlite=new DatabaseSync(':memory:');
  for(const name of fs.readdirSync('drizzle').filter(n=>n.endsWith('.sql')).sort())sqlite.exec(fs.readFileSync('drizzle/'+name,'utf8'));
  const DB={prepare(sql){let values=[];return{bind(...args){values=args;return this},async first(){return sqlite.prepare(sql).get(...values)||null},async all(){return{results:sqlite.prepare(sql).all(...values)}},async run(){return{meta:{changes:Number(sqlite.prepare(sql).run(...values).changes)}}}}}};
  return{DB,sqlite,AI_CONFIG_SECRET:'test-config-secret-at-least-32-characters'};
}

test('official feed failure must surface as an error, never a cached or browser-sent snapshot',async()=>{
  const env=environment();
  const fixtures=[1,2].map(id=>({matchId:id,matchNumStr:'周一00'+id,homeTeamAbbName:'主'+id,awayTeamAbbName:'客'+id,matchDate:'2099-01-01',matchTime:'20:00:00',matchStatus:'Selling'}));
  const blocked=async()=>{throw Error('official source unavailable')};
  const call=async(path,body)=>handleAIRequest(new Request(origin+path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),env,blocked,'测试方法',async()=>[],{internal:true});
  const provider=await(await call('/ai-providers',{name:'测试API',protocol:'chat-completions',baseUrl:'https://models.example/v1',apiKey:'mock-key',models:[{id:'test-model'}],searchMode:'external'})).json();
  await call('/ai-settings',{search:{baseUrl:'https://search.example',apiKey:'mock-search'}});

  // 不存在任何允许浏览器回传赛单快照的写入口
  const injected=await call('/football-feed/import',{value:{matchInfoList:[{subMatchList:fixtures}]},fetchedAt:Date.now()});
  assert.equal(injected,null);
  assert.equal(env.sqlite.prepare("SELECT count(*) AS n FROM ai_state WHERE key='feed:snapshot'").get().n,0);

  // 后端取不到官方赛单时直接失败，不生成任务
  const failure=await call('/ai-jobs',{providerId:provider.id,modelId:'test-model',matchIds:['1','2']});
  assert.equal(failure.status,503);
  const created=await failure.json();
  assert.match(created.error||'',/官方赛单暂未取得/);
  assert.match(created.error||'',/不会使用缓存或快照代替实时数据/);
  assert.equal(env.sqlite.prepare("SELECT count(*) AS n FROM ai_state WHERE key LIKE 'job:%'").get().n,0);
  env.sqlite.close();
});
