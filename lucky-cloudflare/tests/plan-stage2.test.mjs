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

test('staged prediction lets AI decide three Notion tiers and verifies every leg with official SP',async()=>{
  const env=environment();
  const fixtures=[1,2].map(id=>({matchId:id,matchNumStr:'周一00'+id,homeTeamAbbName:'主'+id,awayTeamAbbName:'客'+id,homeTeamAllName:'主队'+id,awayTeamAllName:'客队'+id,matchDate:'2099-01-01',matchTime:'20:00:00',matchStatus:'Selling',hhad:{goalLine:-1},had:{h:4,d:3,a:2,updateDate:'2099-01-01',updateTime:'12:00:00'},ttg:{s1:5,s2:4,updateDate:'2099-01-01',updateTime:'12:00:00'},poolList:[{poolCode:'HAD',poolStatus:'Selling',bettingSingle:1,bettingAllup:1},{poolCode:'TTG',poolStatus:'Selling',bettingSingle:0,bettingAllup:1}]}));
  const feed=async()=>({value:{matchInfoList:[{subMatchList:fixtures}]}});
  const method=fs.readFileSync('prediction-method.md','utf8');
  const call=async(path,body)=>handleAIRequest(new Request(origin+path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),env,feed,method,async()=>[],{internal:true,staged:true});
  const provider=await(await call('/ai-providers',{name:'测试API',protocol:'chat-completions',baseUrl:'https://models.example/v1',apiKey:'mock-key',models:[{id:'test-model'}],searchMode:'external'})).json();
  await call('/ai-settings',{search:{baseUrl:'https://search.example',apiKey:'mock-search'}});
  const created=await(await call('/ai-jobs',{providerId:provider.id,modelId:'test-model',matchIds:['1','2']})).json();
  assert.equal(created.status,'queued');

  const urls=['https://alpha.example/report','https://beta.example/report'];
  const research={summary:'研究摘要',matches:fixtures.map(f=>({matchId:String(f.matchId),identityVerified:true,verification:'身份已核对',form:'近况有依据',lineup:'阵容有依据',tactics:'战术有依据',marketContext:'市场有依据',motivation:'战意有依据',mainScore:'1-0',upsetScenario:'1-1',bestMarket:'胜平负',bestOption:'胜',confidence:'无法可靠量化',risk:'临场变化',gaps:[],sources:urls.map((url,i)=>({id:'s'+(i+1),url,title:'来源'+i,publishedAt:'2020-01-01',accessedAt:'2020-01-01',kind:'独立来源',independenceKey:'src'+i,evidence:'正文事实'})),comparisons:['had','hhad','crs','ttg','hafu'].map(market=>({market,judgement:'已比较'+market})),candidates:[{market:'had',code:'h',scenario:'primary',reason:'主胜有依据',risk:'被扳平',evidenceIds:['s1','s2']},{market:'had',code:'d',scenario:'alternative',reason:'平局备选',risk:'主队把握机会',evidenceIds:['s1','s2']},{market:'ttg',code:'s1',scenario:'alternative',reason:'总进球1有依据',risk:'节奏开放',evidenceIds:['s1','s2']}]})),gaps:[],recheck:[]};
  const pick=(matchId,market,code,scenario='primary')=>({matchId,market,code,scenario,reason:'AI推演依据',risk:'新增命中条件'});
  const decision={overallVerification:'官方赛单与SP已核对',tiers:[
    {key:'hundred',legs:[pick('1','had','h'),pick('2','ttg','s1')],selectionReason:'独立推演百倍',upgradeNote:'限制较少的基础组合',correlationNote:'与2000倍共享首场',recommendationOrder:'第一优先：条件最少',calculationExplanation:'4 × 5 = 20，1注2元1倍，返还40元',risk:'两关须同时命中'},
    {key:'twoThousand',legs:[pick('1','had','d'),pick('2','ttg','s1')],selectionReason:'收窄为平局',upgradeNote:'覆盖范围缩小：主胜改主平',correlationNote:'与百倍共享第二场',recommendationOrder:'第二优先',calculationExplanation:'3 × 5 = 15，1注2元1倍，返还30元',risk:'平局条件更苛刻'},
    {key:'higher',legs:[pick('1','had','h'),pick('2','had','h')],selectionReason:'换入另一场胜平负',upgradeNote:'换入其他比赛：第二场改胜平负',correlationNote:'与百倍共享首场',recommendationOrder:'第三优先',calculationExplanation:'4 × 4 = 16，1注2元1倍，返还32元',risk:'两场都须主胜'}
  ],gaps:['首发待确认'],recheck:['核对官方让球']};

  const calls={research:0,decision:0},prompts=[];
  const nativeFetch=globalThis.fetch;
  globalThis.fetch=async(url,opts={})=>{
    const target=String(url);
    if(target.startsWith('https://search.example/'))return Response.json({results:urls.map((url,i)=>({url,title:'资料'+i,raw_content:'公开正文事实。'.repeat(80),published_date:'2020-01-01'}))});
    if(target.startsWith('https://models.example/')){
      const body=JSON.parse(opts.body||'{}'),prompt=String(body.input||JSON.stringify(body.messages||''));
      prompts.push(prompt);
      if(prompt.includes('阶段二：按《预测新版》')){calls.decision++;return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(decision)}}]})}
      calls.research++;return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(research)}}]});
    }
    throw Error('Unexpected external request: '+target);
  };
  try{
    const steps=[];
    for(let i=0;i<5;i++){const step=await(await call('/ai-jobs/'+created.id+'/run',{})).json();steps.push(step.status+':'+step.message);if(step.status!=='queued')break}
    const final=await(await call('/ai-jobs/'+created.id+'/run',{})).json();
    assert.equal(final.status,'completed',final.message+' | '+JSON.stringify(final.report?.gaps)+' | '+JSON.stringify(final.report?.plans?.map(p=>({key:p.key,odds:p.odds,decision:p.decisionBased,note:p.validationNote,legs:p.legs?.length,dup:p.duplicateOf}))));
    assert.equal(calls.research,1);assert.equal(calls.decision,1);
    assert.match(prompts[1],/## 七、预测组合方法与计算规则/);
    assert.match(prompts[1],/更高赔率方案/);
    const report=final.report;
    assert.equal(report.plans.length,3);
    assert.ok(report.plans.every(p=>p.decisionBased===true),JSON.stringify(report.plans.map(p=>p.validationNote)));
    assert.equal(report.plans[0].odds,20);
    assert.equal(report.plans[0].legs[0].sp,4);
    assert.equal(report.plans[0].legs[1].sp,5);
    assert.equal(report.plans[0].upgradeNote,'限制较少的基础组合');
    assert.equal(report.plans[1].calculationExplanation,'3 × 5 = 15，1注2元1倍，返还30元');
    assert.equal(report.plans[2].recommendationOrder,'第三优先');
    assert.ok(report.gaps.includes('首发待确认'));
    assert.ok(report.recheck.includes('核对官方让球'));
    assert.equal(report.overallVerification,'官方赛单与SP已核对');
    const saved=JSON.parse(env.sqlite.prepare('SELECT value FROM ai_state WHERE key=?').get('job:'+created.id).value);
    assert.equal(saved.researchCheckpoint,undefined);
  }finally{globalThis.fetch=nativeFetch;env.sqlite.close()}
});
