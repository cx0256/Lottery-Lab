import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPlans, makeLeg } from '../ai-domain.mjs';
test('target odds and alternative count match exhaustive search', () => {
  let seed=123456;const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  for(let sample=0;sample<30;sample++){
    const matches=Array.from({length:2+Math.floor(random()*7)},(_,i)=>({matchId:String(i),matchDate:'2099-01-01',matchTime:'20:00:00',homeTeamAbbName:'h'+i,awayTeamAbbName:'a'+i,matchStatus:'Selling',had:{h:1+random()*20,d:1+random()*20,a:1+random()*20},ttg:{s0:1+random()*20,s1:1+random()*20,s2:1+random()*20},poolList:[{poolCode:'HAD',poolStatus:'Selling',bettingAllup:1},{poolCode:'TTG',poolStatus:'Selling',bettingAllup:1}]}));
    const research={matches:matches.map(f=>({matchId:f.matchId,fixture:f,candidates:[...['h','d','a'].map(code=>({market:'had',code,reason:'r',risk:'r',scenario:random()<.5?'primary':'alternative'})),...['s0','s1','s2'].map(code=>({market:'ttg',code,reason:'r',risk:'r',scenario:random()<.5?'primary':'alternative'}))]}))};
    const feed={value:{matchInfoList:[{subMatchList:matches}]},fetchedAt:Date.now()},actual=buildPlans(research,feed);
    const groups=research.matches.map(row=>row.candidates.map(candidate=>makeLeg(row.fixture,candidate,feed.fetchedAt)));
    const targets=[100,2000,3000],best=targets.map(()=>({above:null,below:null}));
    function walk(start,legs){
      if(legs.length>=2){const odds=Number(legs.reduce((n,l)=>n*l.sp,1).toFixed(10)),alt=legs.filter(l=>l.scenario==='alternative').length;
        targets.forEach((target,i)=>{const side=odds>=target?'above':'below',distance=Math.abs(Math.log(odds/target)),current=best[i][side];if(!current||distance<current.distance-1e-9||(Math.abs(distance-current.distance)<1e-9&&alt<current.alt))best[i][side]={odds,distance,alt}})}
      if(legs.length<4)for(let i=start;i<groups.length;i++)for(const leg of groups[i])walk(i+1,[...legs,leg]);
    }
    walk(0,[]);
    actual.forEach((plan,i)=>{const expected=best[i].above||best[i].below;assert.equal(plan.odds,expected.odds);assert.equal(plan.legs.filter(l=>l.scenario==='alternative').length,expected.alt)});
  }
});
