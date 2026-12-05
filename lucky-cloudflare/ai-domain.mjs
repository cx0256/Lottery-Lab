export const marketNames = { had: '胜平负', hhad: '让球胜平负', crs: '比分', ttg: '总进球', hafu: '半全场' };
export const codes = {
  had: ['h','d','a'], hhad: ['h','d','a'],
  crs: ['s01s00','s02s00','s02s01','s03s00','s03s01','s03s02','s04s00','s04s01','s04s02','s05s00','s05s01','s05s02','s1sh','s00s00','s01s01','s02s02','s03s03','s1sd','s00s01','s00s02','s01s02','s00s03','s01s03','s02s03','s00s04','s01s04','s02s04','s00s05','s01s05','s02s05','s1sa'],
  ttg: Array.from({length:8},(_,i)=>'s'+i), hafu: ['hh','hd','ha','dh','dd','da','ah','ad','aa']
};
export const planTiers = [
  {key:'hundred',name:'百倍方案',target:100},
  {key:'twoThousand',name:'2000倍方案',target:2000},
  {key:'higher',name:'更高赔率方案',target:3000}
];
const text = { type: 'string' };
const list = items => ({ type:'array', items });
const object = properties => ({ type:'object', properties, required:Object.keys(properties), additionalProperties:false });
export const researchSchema = object({
  summary: text,
  matches: list(object({
    matchId:text, identityVerified:{type:'boolean'}, verification:text,
    form:text, lineup:text, tactics:text, marketContext:text, motivation:text,
    mainScore:text, upsetScenario:text, bestMarket:text, bestOption:text,
    confidence:text, risk:text, gaps:list(text),
    sources:list(object({id:text,url:text,title:text,publishedAt:text,accessedAt:text,kind:text,independenceKey:text,evidence:text})),
    comparisons:list(object({market:{enum:Object.keys(marketNames)},judgement:text})),
    candidates:{type:'array',maxItems:6,items:object({
      market:{enum:Object.keys(marketNames)},code:text,scenario:{enum:['primary','alternative']},reason:text,risk:text,evidenceIds:list(text)
    })}
  })),
  gaps:list(text), recheck:list(text)
});
export const planDecisionSchema = object({
  overallVerification: text,
  tiers: list(object({
    key: {enum:['hundred','twoThousand','higher']},
    selectionReason: text,
    upgradeNote: text,
    correlationNote: text,
    recommendationOrder: text,
    calculationExplanation: text,
    risk: text,
    legs: list(object({
      matchId:text, market:{enum:Object.keys(marketNames)}, code:text,
      scenario:{enum:['primary','alternative']}, reason:text, risk:text
    }))
  })),
  gaps:list(text), recheck:list(text)
});
export function safeURL(value) {
  try { const u = new URL(value); return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&u.hostname.includes('.')&&!/^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.)/.test(u.hostname) ? u.href : null; } catch { return null; }
}
export function kickoff(match) { return Date.parse(match.matchDate+'T'+match.matchTime+'+08:00'); }
export function pools(match, market, now=Date.now()) {
  if(match.isHide||match.matchStatus!=='Selling'||kickoff(match)<=now)return [];
  return (match.poolList||[]).filter(p=>p.poolCode?.toLowerCase()===market&&p.poolStatus==='Selling'&&
    (!p.poolCloseDate||!p.poolCloseTime||Date.parse(p.poolCloseDate+'T'+p.poolCloseTime+'+08:00')>now));
}
export function label(market, code) {
  if(market==='had'||market==='hhad')return {h:'胜',d:'平',a:'负'}[code];
  if(market==='ttg')return code==='s7'?'7+':code.slice(1);
  if(market==='hafu')return code.split('').map(c=>({h:'胜',d:'平',a:'负'}[c])).join('');
  if(['s1sh','s1sd','s1sa'].includes(code))return {s1sh:'胜其它',s1sd:'平其它',s1sa:'负其它'}[code];
  const m=/^s(\d\d)s(\d\d)$/.exec(code);return m?Number(m[1])+'-'+Number(m[2]):'';
}
export function makeLeg(match, candidate, fetchedAt, now=Date.now()) {
  if(!codes[candidate.market]?.includes(candidate.code))return null;
  const sp=Number(match[candidate.market]?.[candidate.code]);
  const available=pools(match,candidate.market,now);
  if(!Number.isFinite(sp)||sp<1||!available.some(p=>Number(p.bettingAllup)===1))return null;
  const line=Number(match.hhad?.goalLine);
  if(candidate.market==='hhad'&&(!String(match.hhad?.goalLine??'').trim()||!Number.isInteger(line)))return null;
  return {matchId:match.matchId,num:match.matchNumStr,home:match.homeTeamAbbName,away:match.awayTeamAbbName,homeFull:match.homeTeamAllName||match.homeTeamAbbName,awayFull:match.awayTeamAllName||match.awayTeamAbbName,homeId:match.homeTeamId??null,awayId:match.awayTeamId??null,league:match.leagueAbbName||match.leagueAllName||'',matchDate:match.matchDate,matchTime:match.matchTime,businessDate:match.businessDate,
    kickoff:kickoff(match),market:candidate.market,code:candidate.code,label:label(candidate.market,candidate.code),sp,
    line:candidate.market==='hhad'?line:0,single:available.some(p=>Number(p.bettingSingle)===1),allUp:true,
    source:match.__source||'中国竞彩网官方SP',spTime:((match[candidate.market]?.updateDate||'')+' '+(match[candidate.market]?.updateTime||'')).trim(),fetchedAt,
    options:['had','hhad'].includes(candidate.market)?codes[candidate.market].map(code=>({code,label:label(candidate.market,code),sp:Number(match[candidate.market]?.[code])||null})):[],
    reason:candidate.reason,risk:candidate.risk,scenario:candidate.scenario};
}
export function payout(legs,multiple=1) {
  const odds=Number(legs.reduce((n,l)=>n*l.sp,1).toFixed(10));
  const cap=legs.length===1?100000:legs.length<=3?200000:legs.length<=5?500000:1000000;
  return {odds,cost:2*multiple,count:1,multiple,uncappedReturn:2*odds*multiple,
    estimatedReturn:Math.floor((Math.min(2*odds,cap)+1e-9)*100)/100*multiple,capped:2*odds>cap};
}
export function summarizePlans(plans){
  const seen=new Map();
  const decorated=plans.map(p=>{const{duplicateOf,...clean}=p;if(!p.legs?.length)return clean;const signature=p.legs.map(l=>[l.matchId,l.market,l.code].join(':')).sort().join('|');if(seen.has(signature))return{...clean,duplicateOf:seen.get(signature)};seen.set(signature,p.key);return clean});
  const uniqueCount=seen.size,reachedTargets=decorated.filter(p=>p.legs?.length&&p.odds>=p.target).length;
  const message=!uniqueCount?'资料或可用选项不足，未生成投注方案；请查看数据缺口':!reachedTargets?'已核验'+uniqueCount+'组不同的备选组合，三档目标均未达到': '已核验'+uniqueCount+'组不同组合，达到'+reachedTargets+'档目标；已核对官方 SP';
  return{plans:decorated,uniqueCount,reachedTargets,message};
}
export function normalizeResearch(raw, fixtures, cutoff=Date.now()) {
  if(!Array.isArray(raw?.matches))throw Error('研究结果格式不完整，请重新预测');
  const rows=fixtures.map(fixture=>{
    const found=raw.matches.filter(m=>String(m.matchId)===String(fixture.matchId));
    if(found.length!==1)return {matchId:String(fixture.matchId),fixture,identityVerified:false,verification:'研究未完整返回该场',sources:[],candidates:[],gaps:['该场研究缺失'],comparisons:[]};
    const row=found[0];
    const sources=(row.sources||[]).filter(s=>safeURL(s.url)&&s.evidence?.trim()&&
      (!Number.isFinite(Date.parse(s.publishedAt))||Date.parse(s.publishedAt)<=cutoff)).map(s=>({...s,url:safeURL(s.url)}));
    const domains=new Set(sources.map(s=>new URL(s.url).hostname.replace(/^www\./,'')));
    const families=new Set(sources.map(s=>s.independenceKey||new URL(s.url).hostname));
    const ids=new Set(sources.map(s=>s.id));
    const complete=Object.keys(marketNames).every(m=>(row.comparisons||[]).some(c=>c.market===m&&c.judgement?.trim()));
    const enough=row.identityVerified&&domains.size>=2&&families.size>=2&&complete&&row.form?.trim()&&row.tactics?.trim();
    const seen=new Set();
    const candidates=(row.candidates||[]).slice(0,6).filter(c=>{
      const key=c.market+':'+c.code;if(seen.has(key))return false;seen.add(key);
      return enough&&['primary','alternative'].includes(c.scenario)&&codes[c.market]?.includes(c.code)&&c.reason?.trim()&&c.risk?.trim()&&c.evidenceIds?.length>=1&&c.evidenceIds.every(id=>ids.has(id));
    });
    return {...row,fixture,sources,candidates,confidence:'无法可靠量化',gaps:[...(row.gaps||[]),...(!enough?['比赛身份、独立来源或五玩法比较不足，不进入组合']:[])]};
  });
  return {summary:String(raw.summary||''),matches:rows,gaps:Array.isArray(raw.gaps)?raw.gaps:[],recheck:Array.isArray(raw.recheck)?raw.recheck:[]};
}
export function buildPlans(research, freshFeed, now=Date.now()) {
  const fixtures=freshFeed.value.matchInfoList.flatMap(g=>g.subMatchList);
  const groups=research.matches.map(row=>{
    const match=fixtures.find(f=>String(f.matchId)===String(row.matchId));
    if(!match||match.homeTeamAbbName!==row.fixture.homeTeamAbbName||match.awayTeamAbbName!==row.fixture.awayTeamAbbName||kickoff(match)!==kickoff(row.fixture))return [];
    return row.candidates.map(c=>makeLeg(match,c,freshFeed.fetchedAt,now)).filter(Boolean);
  }).filter(g=>g.length);
  const tiers=planTiers;
  const best=tiers.map(()=>({above:null,below:null}));
  function consider(legs) {
    const amounts=payout(legs),alt=legs.filter(l=>l.scenario==='alternative').length;
    tiers.forEach((tier,i)=>{
      const above=amounts.odds>=tier.target,slot=above?'above':'below',current=best[i][slot];
      const distance=Math.abs(Math.log(amounts.odds/tier.target));
      if(!current||distance<current.distance-1e-9||(Math.abs(distance-current.distance)<1e-9&&alt<current.alt))best[i][slot]={legs:[...legs],...amounts,distance,alt};
    });
  }
  // Pair up to four distinct matches, then search sorted products near each
  // target. This preserves the exhaustive result without enumerating all
  // 6^4 combinations in the free Worker's short CPU budget.
  function products(selected){
    if(selected.length===1)return selected[0].map(leg=>({odds:leg.sp,legs:[leg],alt:leg.scenario==='alternative'?1:0}));
    const out=[];for(const a of selected[0])for(const b of selected[1])out.push({odds:a.sp*b.sp,legs:[a,b],alt:(a.scenario==='alternative'?1:0)+(b.scenario==='alternative'?1:0)});return out;
  }
  function combination(indices){
    const split=indices.length===4?2:1;
    const left=products(indices.slice(0,split).map(i=>groups[i]));
    const right=products(indices.slice(split).map(i=>groups[i])).sort((a,b)=>a.odds-b.odds||a.alt-b.alt);
    function lowerBound(value){let lo=0,hi=right.length;while(lo<hi){const mid=(lo+hi)>>>1;if(right[mid].odds<value)lo=mid+1;else hi=mid}return lo}
    for(const l of left)for(const tier of tiers){
      const at=lowerBound((tier.target-0.00000000005)/l.odds);
      for(const index of [at,at-1,at+1])if(index>=0&&index<right.length){
        // At the same product, the fewest alternative selections wins.
        const first=lowerBound(right[index].odds);consider([...l.legs,...right[first].legs]);
      }
    }
  }
  function visit(start, indices){
    if(indices.length>=2)combination(indices);
    if(indices.length===4)return;
    for(let i=start;i<groups.length;i++)visit(i+1,[...indices,i]);
  }
  visit(0,[]);
  return tiers.map((tier,i)=>{
    const choice=best[i].above||best[i].below;
    if(!choice)return {...tier,status:'unavailable',reason:'缺少至少两场有独立研究依据、对应SP且仍可过关的比赛',legs:[]};
    const {distance,alt,...plan}=choice;
    return {...tier,...plan,status:plan.odds>=tier.target?'reached':'below',reason:plan.odds>=tier.target?'在有依据候选中选择接近目标的组合':'已核验候选未达目标，展示可计算的最接近方案',risk:'须全部选项命中。具体比分和半全场条件更苛刻；不能将高赔率理解为更准确。'};
  });
}
// AI 按《预测新版》第七/八节直接决定三档方案；程序只负责用官方 SP 还原与核验。
// 任一关不满足证据、身份、玩法、SP 或开售要求时，该档回退到候选池核验算法，绝不编造 SP。
export function buildPlansFromDecision(decision, research, freshFeed, now=Date.now()) {
  const fixtures=freshFeed.value.matchInfoList.flatMap(g=>g.subMatchList);
  const fallback=buildPlans(research,freshFeed,now);
  const rows=new Map(research.matches.map(r=>[String(r.matchId),r]));
  const decisions=Array.isArray(decision?.tiers)?decision.tiers:[];
  return planTiers.map((tier,index)=>{
    const chosen=decisions.find(item=>item?.key===tier.key);
    const revert=reason=>({...fallback[index],decisionBased:false,validationNote:reason+'，已回退到候选池核验方案'});
    if(!chosen)return revert('模型未返回此档决策');
    const picks=Array.isArray(chosen.legs)?chosen.legs:[];
    if(picks.length<2||picks.length>4)return revert('该档选项数量不符合2至4场');
    const seen=new Set(),legs=[];
    for(const pick of picks){
      const matchId=String(pick?.matchId||''),row=rows.get(matchId);
      if(!row)return revert('第'+matchId+'场不在本次研究范围');
      if(seen.has(matchId))return revert('同一组重复选择了第'+matchId+'场');
      seen.add(matchId);
      const match=fixtures.find(f=>String(f.matchId)===matchId);
      if(!match||match.homeTeamAbbName!==row.fixture.homeTeamAbbName||match.awayTeamAbbName!==row.fixture.awayTeamAbbName||kickoff(match)!==kickoff(row.fixture))return revert('第'+matchId+'场比赛身份已变化');
      const candidate=(row.candidates||[]).find(c=>c.market===pick.market&&c.code===pick.code);
      if(!candidate)return revert('第'+matchId+'场所选玩法或选项不在有依据候选池');
      const scenario=['primary','alternative'].includes(pick.scenario)?pick.scenario:candidate.scenario;
      const reason=String(pick.reason||'').trim()||candidate.reason;
      const risk=String(pick.risk||'').trim()||candidate.risk;
      const leg=makeLeg(match,{...candidate,scenario,reason,risk},freshFeed.fetchedAt,now);
      if(!leg)return revert('第'+matchId+'场官方SP不可核验或对应玩法已停售');
      legs.push(leg);
    }
    const amounts=payout(legs);
    return {...tier,...amounts,legs,status:amounts.odds>=tier.target?'reached':'below',
      reason:String(chosen.selectionReason||'').trim()||'按《预测新版》第七节独立推演后组合，已用竞彩SP逐关核验',
      risk:String(chosen.risk||'').trim()||'须全部选项命中。高赔率只表示回报条件更苛刻，不代表预测更准确。',
      upgradeNote:String(chosen.upgradeNote||'').trim(),
      correlationNote:String(chosen.correlationNote||'').trim(),
      recommendationOrder:String(chosen.recommendationOrder||'').trim(),
      calculationExplanation:String(chosen.calculationExplanation||'').trim(),
      source:'AI按《预测新版》第七/八节推演 + 竞彩SP核验',decisionBased:true};
  });
}
