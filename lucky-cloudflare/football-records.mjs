import { codes, label, marketNames, makeLeg, payout, kickoff } from './ai-domain.mjs';
import { officialFootballResult, footballPlanReview, footballStatistics, planFingerprint } from './football-ledger.mjs';
import { RESULT_SOURCE, matchThirdPartyResults } from './third-party-feed.mjs';

const recordAssert=(test,message)=>{if(!test)throw Error(message)};
const recordJSON=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const recordId=value=>typeof value==='string'&&/^[\da-f-]{36}$/.test(value);
export async function handleFootballRecords(request,env,context){
  const{get,put,body,freshFeed,db}=context,url=new URL(request.url),path=url.pathname;
  const prefixEnd=prefix=>prefix.slice(0,-1)+String.fromCharCode(prefix.charCodeAt(prefix.length-1)+1);
  const rows=async(prefix,limit=1000)=>{const r=await db.prepare('SELECT key,value FROM ai_state WHERE key >= ? AND key < ? ORDER BY updated_at DESC LIMIT ?').bind(prefix,prefixEnd(prefix),limit).all();return(r.results||[]).map(r=>JSON.parse(r.value))};
  const getPlans=()=>rows('football-plan:');
  const getResults=async()=>new Map((await rows('football-result:',3000)).map(r=>[String(r.matchId),r]));
  const trackedMatches=async()=>{
    const [plans,jobs]=await Promise.all([getPlans(),allJobs()]);
    return [...plans.flatMap(p=>p.legs),...jobs.flatMap(j=>(j.fixtures||[]).map(f=>({
      matchId:f.matchId,kickoff:kickoff(f),matchDate:f.matchDate,num:f.matchNumStr,
      home:f.homeTeamAbbName,away:f.awayTeamAbbName,homeFull:f.homeTeamAllName,awayFull:f.awayTeamAllName
    })))];
  };
  const happy8Book=async()=>{const[bets,drawRows]=await Promise.all([rows('happy8-bet:',10000),rows('happy8-draw:',10000)]);return{bets,draws:Object.fromEntries(drawRows.map(d=>[d.issue,d])),storage:mode}};
  const mode=env.STORAGE_MODE==='local-preview'?'local-preview':'cloud-d1';
  const snapshot=async(record,description)=>{const value={id:crypto.randomUUID(),createdAt:Date.now(),description,record};await put('football-backup:'+value.id,value);return value};
  const happySnapshot=async(record,description)=>{const value={id:crypto.randomUUID(),createdAt:Date.now(),description,kind:'happy8',record};await put('happy8-backup:'+value.id,value);return value};
  function validateHappyBet(bet){
    recordAssert(bet&&/^[\da-f-]{32,36}$/.test(bet.id||'')&&(bet.issue===null&&bet.draft===true||/^20\d{5}$/.test(String(bet.issue)))&&Array.isArray(bet.rows)&&bet.rows.length>0&&bet.rows.length<=50&&bet.rows.every(row=>Array.isArray(row)&&row.length===10&&new Set(row).size===10&&row.every(n=>Number.isInteger(n)&&n>=1&&n<=80))&&Number.isFinite(bet.time),'快乐8投注格式无效');
  }
  async function saveHappyBet(bet){
    validateHappyBet(bet);
    const key='happy8-bet:'+bet.id, deleted='happy8-deleted:'+bet.id;
    const at=Date.now(), snapshotId=crypto.randomUUID();
    const backup={id:snapshotId,createdAt:at,description:'快乐8保存快照',kind:'happy8',record:bet};
    // Insert the record and its backup together, even when a retry races another request.
    const result=await db.prepare(
      'INSERT INTO ai_state (key,value,updated_at) '+
      'SELECT key,value,updated_at FROM (SELECT ? AS key,? AS value,? AS updated_at UNION ALL SELECT ?,?,?) '+
      'WHERE NOT EXISTS (SELECT 1 FROM ai_state WHERE key IN (?,?))'
    ).bind(key,JSON.stringify(bet),at,'happy8-backup:'+snapshotId,JSON.stringify(backup),at,key,deleted).run();
    if(result.meta?.changes===2)return bet;
    const existing=await get(key);
    recordAssert(existing,'该记录已删除，请重新生成方案');
    return existing;
  }
  const publicPlan=(p,results)=>({...p,settlement:footballPlanReview(p,results),storage:mode});
  function validateStoredPlan(p){
    recordAssert(p&&recordId(p.id)&&Array.isArray(p.legs)&&p.legs.length>=1&&p.legs.length<=8,'备份方案格式无效');
    recordAssert(Number.isSafeInteger(p.multiple)&&p.multiple>0&&p.multiple<=100000,'方案倍数无效');
    recordAssert(Number.isFinite(p.time)&&p.time>0&&p.time<=Date.now()+60000,'方案保存时间无效');
    recordAssert(new Set(p.legs.map(l=>String(l.matchId))).size===p.legs.length,'同一方案不能重复选择同一场比赛');
    for(const l of p.legs)recordAssert(/^\d+$/.test(String(l.matchId))&&codes[l.market]?.includes(l.code)&&Number.isFinite(l.sp)&&l.sp>=1&&l.sp<=100000&&Number.isFinite(l.kickoff)&&typeof l.home==='string'&&typeof l.away==='string'&&(l.market!=='hhad'||Number.isInteger(l.line)),'方案选项或SP格式无效');
  }
  async function savePlan(p){validateStoredPlan(p);const existing=await get('football-plan:'+p.id);if(existing)return existing;await put('football-plan:'+p.id,p);await snapshot(p,'保存方案');return p}
  const allJobs=()=>rows('job:',300);
  async function updateHappy8(b,restore=false){
    recordAssert((b.upserts||[]).length<=200&&(b.deletedIds||[]).length<=200&&Object.keys(b.draws||{}).length<=200,'每次最多更新200条快乐8记录');
    for(const bet of b.upserts||[]){validateHappyBet(bet);if(!restore&&await get('happy8-deleted:'+bet.id))continue;if(await get('happy8-bet:'+bet.id))continue;await put('happy8-bet:'+bet.id,bet);await happySnapshot(bet,'快乐8保存快照')}
    for(const id of b.deletedIds||[]){recordAssert(/^[\da-f-]{32,36}$/.test(id),'投注编号无效');const previous=await get('happy8-bet:'+id);if(previous)await happySnapshot(previous,'快乐8删除前快照');await put('happy8-deleted:'+id,{at:Date.now()});await db.prepare('DELETE FROM ai_state WHERE key=?').bind('happy8-bet:'+id).run()}
    for(const[issue,d]of Object.entries(b.draws||{})){recordAssert(/^20\d{5}$/.test(issue)&&Array.isArray(d.numbers)&&d.numbers.length===20&&new Set(d.numbers).size===20&&d.numbers.every(n=>Number.isInteger(n)&&n>=1&&n<=80)&&(d.top===null||Number.isFinite(d.top)&&d.top>=0&&d.top<=5000000),'快乐8开奖格式无效');await put('happy8-draw:'+issue,{...d,issue,updatedAt:Date.now()})}
    return happy8Book();
  }
  if(path==='/happy8-records'&&request.method==='GET')return recordJSON(await happy8Book());
  if(path==='/happy8-records/save'&&request.method==='POST')return recordJSON({bet:await saveHappyBet((await body()).bet)});
  if(path==='/happy8-records'&&request.method==='POST')return recordJSON(await updateHappy8(await body()));
  async function syncResults(){
    const now=Date.now(),known=await getResults(),dates=new Set();
    const matches=await trackedMatches();
    for(const f of matches)if(f.kickoff<now){const r=known.get(String(f.matchId));if(r?.status==='final'&&(now-r.fetchedAt<12*3600000||now-f.kickoff>7*86400000))continue;const date=f.matchDate||new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai'}).format(new Date(f.kickoff));dates.add(date)}
    let fetched=0,updated=0;const errors=[],pages=new Map();
    const fetchPage=date=>{
      if(!pages.has(date))pages.set(date,context.resultFeed(date));
      return pages.get(date);
    };
    for(const date of [...dates].sort().reverse().slice(0,12)){
      const last=await get('football-result-fetch:'+date);if(last&&now-last.at<60000)continue;
      try{
        const previous=new Date(Date.parse(date+'T00:00:00Z')-86400000).toISOString().slice(0,10);
        const outcomes=await Promise.allSettled([fetchPage(date),fetchPage(previous)]);
        const data=outcomes.flatMap(item=>item.status==='fulfilled'?item.value:[]);
        if(outcomes.every(item=>item.status==='rejected'))throw Error('第三方赛果未取得');
        if(outcomes.some(item=>item.status==='rejected'))errors.push(date+' 的相邻销售日赛果未完整取得');
        fetched++;
        for(const result of matchThirdPartyResults(date,matches,data,now)){
          const old=known.get(result.matchId);
          if(old?.manual||old?.status==='review'||old?.status==='final'&&old.source!==RESULT_SOURCE)continue;
          if(old&&['home','away','halfHome','halfAway'].every(key=>old[key]===result[key]))continue;
          await put('football-result:'+result.matchId,result);known.set(result.matchId,result);updated++;
        }
        await put('football-result-fetch:'+date,{at:Date.now(),count:data.length});
      }catch{errors.push(date+' 的第三方赛果暂未取得')}
    }
    const status={at:Date.now(),fetchedDates:fetched,updatedResults:updated,pendingDates:Math.max(0,dates.size-12),errors,source:RESULT_SOURCE};await put('football-sync-status',status);return status;
  }
  if(path==='/football-storage'&&request.method==='GET'){const[plans,backups]=await Promise.all([getPlans(),rows('football-backup:',1000)]);return recordJSON({mode,persistent:true,cloud:mode==='cloud-d1',message:mode==='cloud-d1'?'已连接云端数据库':'当前为本机测试数据库，尚未同步到云端',counts:{plans:plans.length,backups:backups.length}})}
  if(path==='/football-plans'&&request.method==='GET'){const[results,plans]=await Promise.all([getResults(),getPlans()]);return recordJSON({storage:mode,plans:plans.map(p=>publicPlan(p,results))})}
  if(path==='/football-plans/preview'&&request.method==='GET'){
    const job=await get('job:'+url.searchParams.get('job')),tier=url.searchParams.get('tier'),selected=job?.report?.plans?.find(p=>p.key===tier);recordAssert(selected?.legs?.length,'此档暂无可预览的方案');
    const p={id:null,time:job.report.cutoff||job.createdAt,legs:selected.legs,multiple:1,estimate:payout(selected.legs).estimatedReturn,aiJobId:job.id,aiTier:tier,analysisCutoff:job.report.cutoff,model:job.modelId,provider:job.providerName,source:'ai',ticket:null,draft:true};return recordJSON(publicPlan(p,await getResults()));
  }
  if(path==='/football-plans'&&request.method==='POST'){
    const b=await body(),multiple=Number(b.multiple||1);recordAssert(Number.isSafeInteger(multiple)&&multiple>0&&multiple<=100000,'请填写1至100000之间的整数倍数');
    let original,job=null;
    if(b.jobId){recordAssert(recordId(b.jobId),'预测编号无效');job=await get('job:'+b.jobId);original=job?.report?.plans?.find(p=>p.key===b.tier)?.legs;recordAssert(original?.length,'预测方案不存在')}
    else original=b.legs;
    recordAssert(Array.isArray(original)&&original.length>=1&&original.length<=8,'请选择1至8场比赛');
    const feed=await freshFeed(),fixtures=feed.value.matchInfoList.flatMap(g=>g.subMatchList);
    const legs=original.map(l=>{const f=fixtures.find(f=>String(f.matchId)===String(l.matchId));recordAssert(f&&f.homeTeamAbbName===l.home&&f.awayTeamAbbName===l.away&&kickoff(f)===l.kickoff,'比赛已变化，请刷新选项');const current=makeLeg(f,l,feed.fetchedAt);recordAssert(current,'选项已停售、开赛或未开放过关');return current});
    const limit=legs.some(l=>['crs','hafu'].includes(l.market))?4:legs.some(l=>l.market==='ttg')?6:8;recordAssert(legs.length<=limit,'当前玩法超过允许串关场次');
    if(legs.length===1)recordAssert(legs[0].single,'此选项未开放单关');
    const expected=b.expectedPrices||original;
    const changed=legs.some((l,i)=>l.sp!==Number(expected[i]?.sp)||l.market==='hhad'&&l.line!==Number(expected[i]?.line));
    if(changed)return recordJSON({error:'SP或让球值已变化，请重新核对后保存',code:'SP_CHANGED',legs,...payout(legs,multiple)},409);
    const fingerprint=planFingerprint(legs),existing=(await getPlans()).find(p=>p.fingerprint===fingerprint&&p.multiple===multiple&&p.aiJobId===(job?.id||null)&&Date.now()-p.time<20*60000);
    if(existing)return recordJSON({plan:publicPlan(existing,await getResults()),duplicate:true});
    const p={id:crypto.randomUUID(),time:Date.now(),updatedAt:Date.now(),legs,multiple,estimate:payout(legs,multiple).estimatedReturn,fingerprint,aiJobId:job?.id||null,aiTier:job?b.tier:null,analysisCutoff:job?.report?.cutoff||null,model:job?.modelId||null,provider:job?.providerName||null,source:job?'ai':'manual',results:{},ticket:null};
    await savePlan(p);return recordJSON({plan:publicPlan(p,await getResults())},201);
  }
  if(path==='/football-plans/import'&&request.method==='POST'){
    const b=await body();recordAssert(Array.isArray(b.plans)&&b.plans.length<=200,'每次最多导入200个历史方案');let imported=0;
    for(const old of b.plans){
      const id=recordId(old.id)?old.id:crypto.randomUUID();if(await get('football-plan:'+id))continue;
      const p={id,time:Number(old.time),updatedAt:Date.now(),legs:(old.legs||[]).map(l=>({...l,label:label(l.market,l.code),sp:Number(l.sp),line:Number(l.line||0)})),multiple:Number(old.multiple||1),source:'legacy-import',aiJobId:recordId(old.aiJobId)?old.aiJobId:null,aiTier:old.aiTier||null,analysisCutoff:old.analysisCutoff||null,ticket:null,results:{},importedAt:Date.now(),note:'由旧浏览器记录迁移，出票及SP未经独立核实'};
      validateStoredPlan(p);p.fingerprint=planFingerprint(p.legs);p.estimate=payout(p.legs,p.multiple).estimatedReturn;await savePlan(p);imported++;
    }
    return recordJSON({imported});
  }
  const planRoute=/^\/football-plans\/([\da-f-]{36})(?:\/(ticket))?$/.exec(path);
  if(planRoute){const p=await get('football-plan:'+planRoute[1]);if(!p)return recordJSON({error:'方案不存在或尚未从旧设备迁移'},404);
    if(request.method==='DELETE'&&!planRoute[2]){
      await snapshot(p,'删除足球方案前快照');
      await db.prepare('DELETE FROM ai_state WHERE key=?').bind('football-plan:'+p.id).run();
      return recordJSON({deleted:1,id:p.id});
    }
    if(request.method==='GET'&&!planRoute[2])return recordJSON(publicPlan(p,await getResults()));
    if(request.method==='POST'&&planRoute[2]==='ticket'){
      const b=await body();recordAssert(!p.ticket,'此方案已确认出票，原票面快照不再覆盖');recordAssert(Array.isArray(b.prices)&&b.prices.length===p.legs.length,'请填写每场实际票面SP');
      const prices=b.prices.map(Number);recordAssert(prices.every(x=>Number.isFinite(x)&&x>=1&&x<=100000),'票面SP无效');
      const multiple=Number(b.multiple||p.multiple);recordAssert(Number.isSafeInteger(multiple)&&multiple>0&&multiple<=100000,'出票倍数无效');
      await snapshot(p,'确认出票前快照');p.ticket={confirmedAt:Date.now(),multiple,legs:p.legs.map((l,i)=>({...l,sp:prices[i]})),note:String(b.note||'').slice(0,120)};p.updatedAt=Date.now();await put('football-plan:'+p.id,p);await snapshot(p,'已确认出票');return recordJSON(publicPlan(p,await getResults()));
    }
  }
  if(path==='/football-results/import'&&request.method==='POST'){
    const b=await body(),date=String(b.date||''),rows=Array.isArray(b.rows)?b.rows:Array.isArray(b.matchResult)?b.matchResult:null;
    recordAssert(/^20\d{2}-\d{2}-\d{2}$/.test(date)&&rows&&rows.length<=500,'赛果批次无效');
    const known=await getResults(),targetIds=new Set((await trackedMatches()).map(f=>String(f.matchId)));
    let updated=0,matched=0;
    for(const row of rows){
      const result=officialFootballResult(row);if(!result||!targetIds.has(result.matchId))continue;matched++;
      const old=known.get(result.matchId);if(old?.status==='final'&&result.status!=='final')continue;
      await put('football-result:'+result.matchId,result);known.set(result.matchId,result);updated++;
    }
    const status={at:Date.now(),fetchedDates:1,updatedResults:updated,matchedRows:matched,pendingDates:0,errors:[],source:'浏览器直连官方赛果'};
    await put('football-result-fetch:'+date,{at:Date.now(),count:rows.length,imported:true});await put('football-sync-status',status);
    return recordJSON(status);
  }
  if(path==='/football-results/manual'&&request.method==='POST'){
    const b=await body(),matchId=String(b.matchId||''),score=/^(\d{1,2})\s*[:：-]\s*(\d{1,2})$/.exec(String(b.score||''));
    recordAssert(/^\d+$/.test(matchId)&&score,'请填写有效比赛编号和全场比分');
    const target=(await trackedMatches()).find(f=>String(f.matchId)===matchId);recordAssert(target,'该比赛不在已保存的预测记录中');
    const half=/^(\d{1,2})\s*[:：-]\s*(\d{1,2})$/.exec(String(b.half||''));
    const homeShort=target.home||target.homeTeamAbbName||target.homeTeam||'',awayShort=target.away||target.awayTeamAbbName||target.awayTeam||'';
    const result={matchId,matchDate:target.matchDate||new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai'}).format(new Date(target.kickoff||Date.now())),
      homeName:target.homeFull||target.homeTeamAllName||homeShort,awayName:target.awayFull||target.awayTeamAllName||awayShort,
      homeShort,awayShort,homeId:target.homeId??target.homeTeamId??null,awayId:target.awayId??target.awayTeamId??null,
      status:'final',home:Number(score[1]),away:Number(score[2]),halfHome:half?Number(half[1]):null,halfAway:half?Number(half[2]):null,
      officialStatus:'manual',rawScore:score[0],source:'用户手动录入',manual:true,sourceUrl:'',fetchedAt:Date.now()};
    await put('football-result:'+matchId,result);
    return recordJSON({result});
  }
  if(path==='/football-results/sync'&&request.method==='POST')return recordJSON(await syncResults());
  if(path==='/football-review'&&request.method==='GET'){const[sync,plans,jobs,results]=await Promise.all([get('football-sync-status'),getPlans(),allJobs(),getResults()]);return recordJSON({storage:mode,at:Date.now(),sync,...footballStatistics(plans,jobs,results)})}
  if(path==='/football-backups'&&request.method==='GET'){const[football,happy8]=await Promise.all([rows('football-backup:',200),rows('happy8-backup:',200)]);return recordJSON({storage:mode,backups:[...football,...happy8].sort((a,b)=>b.createdAt-a.createdAt).map(b=>({id:b.id,createdAt:b.createdAt,description:b.description,kind:b.kind||'football',planId:b.record?.id}))})}
  if(path==='/football-backup'&&request.method==='GET'){
    const[plans,jobs,results,happy8]=await Promise.all([getPlans(),allJobs(),getResults(),happy8Book()]);
    const data={format:'football-pocket-backup',version:1,exportedAt:Date.now(),plans,jobs,results:[...results.values()],happy8};
    return new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="football-backup-'+new Date().toISOString().slice(0,10)+'.json"','Cache-Control':'private, no-store'}});
  }
  async function restore(data){recordAssert(data?.format==='football-pocket-backup'&&data.version===1,'备份格式不支持');recordAssert(Array.isArray(data.plans)&&data.plans.length<=1000&&(data.jobs||[]).length<=300&&(data.results||[]).length<=3000,'备份记录过多，请分批恢复');let restored=0;
    for(const p of data.plans){validateStoredPlan(p);if(await get('football-plan:'+p.id))continue;await savePlan(p);restored++}
    for(const j of data.jobs||[]){recordAssert(recordId(j.id)&&Array.isArray(j.fixtures)&&j.fixtures.length<=8,'研究备份无效');if(!await get('job:'+j.id)){const copy={...j,status:['queued','running'].includes(j.status)?'interrupted':j.status,message:['queued','running'].includes(j.status)?'从备份恢复的任务，不自动重启':j.message};await put('job:'+j.id,copy)}}
    if(data.happy8){for(let i=0;i<(data.happy8.bets||[]).length;i+=100)await updateHappy8({upserts:data.happy8.bets.slice(i,i+100)},true);const entries=Object.entries(data.happy8.draws||{});for(let i=0;i<entries.length;i+=100)await updateHappy8({draws:Object.fromEntries(entries.slice(i,i+100))},true)}
    // Official results are re-fetched after restoring instead of trusting imported scores.
    return{restored,note:'原有记录不覆盖；赛果将从官方重新查询'};
  }
  if(path==='/football-backup'&&request.method==='POST')return recordJSON(await restore(await body()));
  const restoreRoute=/^\/football-backups\/([\da-f-]{36})\/restore$/.exec(path);
  if(restoreRoute&&request.method==='POST'){const b=await get('football-backup:'+restoreRoute[1])||await get('happy8-backup:'+restoreRoute[1]);recordAssert(b?.record,'备份快照不存在');if(b.kind==='happy8'){await updateHappy8({upserts:[b.record]},true);return recordJSON({restored:1})}return recordJSON(await restore({format:'football-pocket-backup',version:1,plans:[b.record]}))}
  return recordJSON({error:'未找到此数据操作'},404);
}
