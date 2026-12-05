import { codes, label, marketNames, payout } from './ai-domain.mjs';

export function footballOutcome(leg,result){
  if(!result||result.status!=='final')return null;
  const h=result.home,a=result.away;if(![h,a].every(n=>Number.isInteger(n)&&n>=0))return null;
  if(leg.market==='had'||leg.market==='hhad'){const diff=h-a+(leg.market==='hhad'?leg.line:0);return diff>0?'h':diff<0?'a':'d'}
  if(leg.market==='ttg')return's'+Math.min(h+a,7);
  if(leg.market==='hafu'){if(![result.halfHome,result.halfAway].every(Number.isInteger))return null;const half=result.halfHome-result.halfAway,full=h-a;return(half>0?'h':half<0?'a':'d')+(full>0?'h':full<0?'a':'d')}
  if(leg.market==='crs'){const code='s'+String(h).padStart(2,'0')+'s'+String(a).padStart(2,'0');return codes.crs.includes(code)?code:h>a?'s1sh':h<a?'s1sa':'s1sd'}
  return null;
}
export function officialFootballResult(row,now=Date.now()){
  if(!/^\d+$/.test(String(row?.matchId)))return null;
  const final=/^(\d{1,2})\s*[:：-]\s*(\d{1,2})$/.exec(row.sectionsNo999||''),half=/^(\d{1,2})\s*[:：-]\s*(\d{1,2})$/.exec(row.sectionsNo1||'');
  const officialStatus=String(row.matchResultStatus??''),poolStatus=String(row.poolStatus??'').trim();
  const abnormal=/取消|无效|中止|延期|推迟/.test(String(row.sectionsNo999||''));
  // 官方不同场次的 poolStatus 可能为空或 Payout；matchResultStatus=2（已完成）+正式比分才是最终赛果。
  // 状态 3 为暂停兑奖，无比分或出现取消/无效字样只进入待核对，不能当作待开奖。
  const ready=officialStatus==='2'&&(!poolStatus||poolStatus==='Payout');
  const review=officialStatus==='3'||abnormal||officialStatus==='2'&&!final;
  return{matchId:String(row.matchId),matchDate:row.matchDate,homeName:row.allHomeTeam||row.homeTeam,awayName:row.allAwayTeam||row.awayTeam,homeShort:row.homeTeam,awayShort:row.awayTeam,homeId:row.homeTeamId??null,awayId:row.awayTeamId??null,
    status:ready&&final?'final':review?'review':'pending',home:final?Number(final[1]):null,away:final?Number(final[2]):null,
    halfHome:half?Number(half[1]):null,halfAway:half?Number(half[2]):null,officialStatus,poolStatus,rawScore:row.sectionsNo999||'',source:'中国竞彩网赛果开奖',sourceUrl:'https://www.sporttery.cn/jc/zqsgkj/',fetchedAt:now};
}
export function resultMatchesLeg(leg,result){
  if(!result||String(leg.matchId)!==String(result.matchId))return false;
  const date=leg.matchDate||new Date(leg.kickoff).toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'});
  if(date&&result.matchDate&&date!==result.matchDate)return false;
  if(leg.homeId!=null&&leg.awayId!=null&&result.homeId!=null&&result.awayId!=null)return String(leg.homeId)===String(result.homeId)&&String(leg.awayId)===String(result.awayId);
  return[leg.home,leg.homeFull].filter(Boolean).some(n=>[result.homeName,result.homeShort].includes(n))&&[leg.away,leg.awayFull].filter(Boolean).some(n=>[result.awayName,result.awayShort].includes(n));
}
export function footballLegReview(leg,result){
  const base={matchId:String(leg.matchId),market:leg.market,code:leg.code,choice:label(leg.market,leg.code),state:'pending',actual:null,reason:'待官方赛果',originalReason:leg.reason||'',risk:leg.risk||''};
  if(!result)return base;
  if(!resultMatchesLeg(leg,result))return{...base,state:'review',reason:'比赛身份与保存快照不一致，暂不结算'};
  if(result.status==='review')return{...base,state:'review',reason:'取消、无效或异常场次，等待官方计奖说明',result};
  const actual=footballOutcome(leg,result);
  if(actual===null)return{...base,reason:leg.market==='hafu'&&result.status==='final'?'缺少正式半场比分，暂不计入命中率':'待正式开奖确认',result};
  const correct=actual===leg.code,details=leg.market==='hhad'?'，按主队'+(leg.line>=0?'+':'')+leg.line+'计算':leg.market==='ttg'?'，总进球'+(result.home+result.away):leg.market==='hafu'?'，半场'+result.halfHome+':'+result.halfAway:'';
  return{...base,state:correct?'correct':'incorrect',actual,actualChoice:label(leg.market,actual),reason:'全场'+result.home+':'+result.away+details+'；选择'+base.choice+'，实际'+label(leg.market,actual),result};
}
export function footballPlanReview(plan,results){
  const reviews=plan.legs.map(l=>footballLegReview(l,results.get(String(l.matchId))));
  const incorrect=reviews.some(r=>r.state==='incorrect'),complete=reviews.every(r=>['correct','incorrect'].includes(r.state));
  const state=incorrect?'lost':complete?'won':reviews.some(r=>r.state==='review')?'review':'pending';
  const ticket=plan.ticket,legs=ticket?.legs||plan.legs,multiple=ticket?.multiple||plan.multiple,amounts=payout(legs,multiple);
  return{state,complete,reviews,correct:reviews.filter(r=>r.state==='correct').length,incorrect:reviews.filter(r=>r.state==='incorrect').length,pending:reviews.filter(r=>!['correct','incorrect'].includes(r.state)).length,
    cost:amounts.cost,estimatedReturn:amounts.estimatedReturn,returnAmount:state==='won'?amounts.estimatedReturn:state==='lost'?0:null,amountBasis:ticket?'出票确认 SP，税前测算':'保存 SP，税前测算',ticketConfirmed:!!ticket};
}
export function planFingerprint(legs){return legs.map(l=>[l.matchId,l.market,l.code,l.market==='hhad'?l.line:0].join(':')).sort().join('|')}
export function footballStatistics(plans,jobs,results){
  const stats=()=>({correct:0,incorrect:0,pending:0,review:0,decided:0,rate:null});
  const add=(s,state)=>{s[state]=(s[state]||0)+1;s.decided=s.correct+s.incorrect;s.rate=s.decided?s.correct/s.decided:null};
  const primary=stats(),savedSelections=stats(),parlays=stats(),markets=Object.fromEntries(Object.keys(marketNames).map(m=>[m,stats()]));
  const primaryRows=[],seenPrimary=new Set();
  for(const job of [...jobs].sort((a,b)=>(a.startedAt||a.createdAt)-(b.startedAt||b.createdAt))){
    if(!job.report)continue;
    for(const m of job.report.matches||[]){const c=m.candidates?.find(c=>c.scenario==='primary');if(!c)continue;const key=(job.providerId||job.providerName)+':'+job.modelId+':'+m.matchId;if(seenPrimary.has(key))continue;seenPrimary.add(key);
      const f=m.fixture,leg={matchId:m.matchId,home:f.homeTeamAbbName,away:f.awayTeamAbbName,homeFull:f.homeTeamAllName,awayFull:f.awayTeamAllName,homeId:f.homeTeamId,awayId:f.awayTeamId,matchDate:f.matchDate,kickoff:Date.parse(f.matchDate+'T'+f.matchTime+'+08:00'),market:c.market,code:c.code,line:Number(f.hhad?.goalLine||0),reason:c.reason,risk:c.risk};
      const r=footballLegReview(leg,results.get(String(m.matchId)));add(primary,r.state);add(markets[c.market],r.state);primaryRows.push({...r,home:leg.home,away:leg.away,jobId:job.id,provider:job.providerName||'',model:job.modelId,cutoff:job.report.cutoff});
    }
  }
  const seenLegs=new Set(),seenPlans=new Set();let confirmedCost=0,settledTicketCost=0,settledReturn=0;
  for(const plan of plans){const review=footballPlanReview(plan,results);for(let i=0;i<plan.legs.length;i++){const l=plan.legs[i],key=planFingerprint([l]);if(seenLegs.has(key))continue;seenLegs.add(key);add(savedSelections,review.reviews[i].state)}
    const key=planFingerprint(plan.legs);if(!seenPlans.has(key)){seenPlans.add(key);add(parlays,review.complete?(review.state==='won'?'correct':'incorrect'):review.state==='review'?'review':'pending')}
    if(plan.ticket){confirmedCost+=review.cost;if(review.returnAmount!==null){settledTicketCost+=review.cost;settledReturn+=review.returnAmount}}
  }
  return{primary,savedSelections,parlays,markets,primaryRows,confirmedCost,settledTicketCost,settledReturn,settledProfit:Math.round((settledReturn-settledTicketCost)*100)/100,
    definitions:['主推：同一服务商、模型、比赛只取最早一次有据首选，防止反复预测放大样本。','选项：按比赛、玩法、选项、让球值去重；串关：按不同选项组合去重。','只有正式赛果可判定的样本进入正确率分母；待开奖、缺半场和异常场次不计入。','金额仅统计已确认出票记录，按票面SP税前测算；保存和分享不代表已购票。']};
}
