import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlansFromDecision, planTiers } from '../ai-domain.mjs';

function scenario(){
  const matches=['0','1','2'].map(id=>({
    matchId:id,matchNumStr:'周'+id,matchDate:'2099-01-01',matchTime:'20:00:00',businessDate:'2099-01-01',
    homeTeamAbbName:'主'+id,awayTeamAbbName:'客'+id,homeTeamAllName:'主队'+id,awayTeamAllName:'客队'+id,
    matchStatus:'Selling',hhad:{goalLine:-1},
    had:{h:4,d:3,a:2,updateDate:'2099-01-01',updateTime:'12:00:00'},
    ttg:{s0:10,s1:5,s2:4,updateDate:'2099-01-01',updateTime:'12:00:00'},
    poolList:[
      {poolCode:'HAD',poolStatus:'Selling',bettingSingle:1,bettingAllup:1},
      {poolCode:'TTG',poolStatus:'Selling',bettingSingle:0,bettingAllup:1}
    ]
  }));
  const research={matches:matches.map(f=>({matchId:f.matchId,fixture:f,
    candidates:[
      {market:'had',code:'h',scenario:'primary',reason:'有依据',risk:'风险',evidenceIds:['s1']},
      {market:'ttg',code:'s1',scenario:'alternative',reason:'备选依据',risk:'风险',evidenceIds:['s1']}
    ]}))};
  const feed={value:{matchInfoList:[{subMatchList:matches}]},fetchedAt:1800000000000};
  return {matches,research,feed};
}
const pick=(matchId,market,code,scenario='primary')=>({matchId,market,code,scenario,reason:'AI说明',risk:'AI风险'});
const tier=(key,legs,extra={})=>({key,legs,selectionReason:'独立推演',risk:'须全部命中',...extra});

test('AI 决策档按真实官方 SP 还原，并保留说明字段',()=>{
  const {research,feed}=scenario();
  const decision={tiers:[
    tier('hundred',[pick('0','had','h'),pick('1','ttg','s1')],{upgradeNote:'覆盖范围缩小',correlationNote:'共享首场',recommendationOrder:'优先',calculationExplanation:'4×5=20'}),
    tier('twoThousand',[pick('0','had','h'),pick('2','ttg','s1')]),
    tier('higher',[pick('1','had','h'),pick('2','ttg','s1')])
  ]};
  const plans=buildPlansFromDecision(decision,research,feed);
  assert.equal(plans.length,3);
  assert.deepEqual(plans.map(p=>p.key),planTiers.map(p=>p.key));
  assert.equal(plans[0].odds,20);
  assert.equal(plans[0].sp,undefined); // program fills SP from leg, never trusts AI number
  assert.equal(plans[0].legs[0].sp,4);
  assert.equal(plans[0].legs[1].sp,5);
  assert.equal(plans[0].decisionBased,true);
  assert.equal(plans[0].upgradeNote,'覆盖范围缩小');
  assert.equal(plans[0].correlationNote,'共享首场');
  assert.equal(plans[0].recommendationOrder,'优先');
  assert.equal(plans[0].calculationExplanation,'4×5=20');
  assert.equal(plans[0].status,'below');
  assert.equal(plans[1].legs[1].matchId,'2');
});

test('决策里伪造 SP 不会进入方案，SP 只来自官方快照',()=>{
  const {research,feed}=scenario();
  const decision={tiers:[
    tier('hundred',[{...pick('0','had','h'),sp:9999},pick('1','ttg','s1')]),
    tier('twoThousand',[pick('0','had','h'),pick('2','ttg','s1')]),
    tier('higher',[pick('1','had','h'),pick('2','ttg','s1')])
  ]};
  const plans=buildPlansFromDecision(decision,research,feed);
  assert.equal(plans[0].odds,20);
  assert.equal(plans[0].legs[0].sp,4);
});

test('不在候选池、重复场次或身份不符的档会回退，不会编造选项',()=>{
  const {research,feed}=scenario();
  const good=[pick('0','had','h'),pick('1','ttg','s1')];
  const bad=[
    {name:'候选池外',legs:[pick('0','had','a'),pick('1','ttg','s1')]},
    {name:'同组重复',legs:[pick('0','had','h'),pick('0','ttg','s1')]},
    {name:'未研究比赛',legs:[pick('9','had','h'),pick('1','ttg','s1')]}
  ];
  for(const item of bad){
    const decision={tiers:[tier('hundred',item.legs),tier('twoThousand',good),tier('higher',good)]};
    const plans=buildPlansFromDecision(decision,research,feed);
    assert.equal(plans[0].decisionBased,false,item.name);
    assert.ok(plans[0].validationNote,item.name);
    assert.ok(plans[0].odds>0,item.name);
  }
});

test('整份决策缺失时全部回退到候选池核验算法',()=>{
  const {research,feed}=scenario();
  const plans=buildPlansFromDecision(null,research,feed);
  assert.equal(plans.length,3);
  assert.ok(plans.every(p=>p.decisionBased===false&&p.validationNote));
});
