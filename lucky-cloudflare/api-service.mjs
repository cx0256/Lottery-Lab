import { researchSchema, planDecisionSchema, normalizeResearch, buildPlans, buildPlansFromDecision, makeLeg, payout, kickoff, summarizePlans } from './ai-domain.mjs';
import { AI_PROTOCOLS, remoteURL, listProviderModels, callPredictionModel, collectMatchEvidence, validateNativeSearchOptions, verifyNativeCitations, usesDeepSeekSearch } from './api-providers.mjs';
import { handleFootballRecords } from './football-records.mjs';

const aiEncoder=new TextEncoder();
const aiJSON=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
function aiAssert(ok,message){if(!ok)throw Error(message)}
class AIHTTPError extends Error{constructor(message,status){super(message);this.status=status}}
async function aiKey(secret){return crypto.subtle.importKey('raw',await crypto.subtle.digest('SHA-256',aiEncoder.encode(secret)),{name:'AES-GCM'},false,['encrypt','decrypt'])}
function aiBase64(bytes){return btoa(String.fromCharCode(...new Uint8Array(bytes)))}
function aiBytes(value){return Uint8Array.from(atob(value),c=>c.charCodeAt(0))}
async function aiSeal(value,secret){const iv=crypto.getRandomValues(new Uint8Array(12)),cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},await aiKey(secret),aiEncoder.encode(JSON.stringify(value)));return aiBase64(iv)+'.'+aiBase64(cipher)}
async function aiUnseal(value,secret){try{const[iv,cipher]=value.split('.');return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:aiBytes(iv)},await aiKey(secret),aiBytes(cipher))))}catch{throw Error('配置无法解密，请检查部署密钥是否改变')}}
async function aiToken(secret,origin,day=Math.floor(Date.now()/86400000)){const key=await crypto.subtle.importKey('raw',aiEncoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return aiBase64(await crypto.subtle.sign('HMAC',key,aiEncoder.encode(origin+':'+day)))}
function aiPublicProvider(p){const{apiKey,...rest}=p;return{...rest,hasApiKey:!!apiKey,keyHint:apiKey?'•••• '+apiKey.slice(-4):''}}
function aiPublicSettings(s){const{apiKey,...search}=s.search||{};return{...s,search:{...search,hasApiKey:!!apiKey,keyHint:apiKey?'•••• '+apiKey.slice(-4):''}}}

export async function handleAIRequest(request,env,getFeed,method,resultFeed,execution={}){
  const url=new URL(request.url),route=url.pathname;
  const footballRoute=route==='/happy8-records'||route==='/happy8-records/save'||/^\/football-(plans(?:\/|$)|review$|storage$|results\/(?:sync|import|manual)$|backups(?:\/|$)|backup$)/.test(route);
  if((!route.startsWith('/ai-')&&!footballRoute)||route==='/ai-settings.html')return null;
  if(!['GET','POST'].includes(request.method))return aiJSON({error:'不支持的操作'},405);
  const storageReady=!!env?.DB&&String(env?.AI_CONFIG_SECRET||'').length>=32;
  if(!storageReady)return route==='/ai-status'||route==='/ai-config'?aiJSON({mode:'api',available:false,storageReady:false,providers:[],settings:{search:{}},message:'API 模式已就绪，部署后需配置数据存储和服务端加密密钥'}):aiJSON({error:'服务端配置尚未完成：需要数据库及 AI_CONFIG_SECRET（至少32字符）'},503);
  const db=env.DB,secret=env.AI_CONFIG_SECRET;
  const getRow=key=>db.prepare('SELECT value FROM ai_state WHERE key = ?').bind(key).first();
  const get=async(key,sealed=false)=>{const r=await getRow(key);return r?(sealed?aiUnseal(r.value,secret):JSON.parse(r.value)):null};
  const put=async(key,value,sealed=false)=>db.prepare('INSERT INTO ai_state (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at').bind(key,sealed?await aiSeal(value,secret):JSON.stringify(value),Date.now()).run();
  const prefixEnd=prefix=>prefix.slice(0,-1)+String.fromCharCode(prefix.charCodeAt(prefix.length-1)+1);
  const list=async prefix=>{const r=await db.prepare('SELECT key,value FROM ai_state WHERE key >= ? AND key < ? ORDER BY updated_at DESC LIMIT 60').bind(prefix,prefixEnd(prefix)).all();return r.results||[]};
  const getProviders=async()=>Promise.all((await list('provider:')).map(r=>aiUnseal(r.value,secret)));
  const getSettings=async()=>await get('settings',true)||{defaultProviderId:'',defaultModelId:'',search:{baseUrl:'https://api.tavily.com',apiKey:''}};
  const getJobs=async()=>{const rows=await list('job:');return rows.map(r=>JSON.parse(r.value))};
  const publicJob=j=>{const {researchCheckpoint,...visible}=j;const result={...visible,events:(j.events||[]).slice(-30)};if(j.report){const summary=summarizePlans(j.report.plans||[]);result.report={...j.report,plans:summary.plans};if(j.status==='completed'){result.status=summary.uniqueCount?'completed':'insufficient_data';result.message=summary.message}}return result};
  async function config(){const[providers,settings]=await Promise.all([getProviders(),getSettings()]);return{mode:'api',storageReady:true,token:await aiToken(secret,url.origin),providers:providers.map(aiPublicProvider),settings:aiPublicSettings(settings),available:providers.some(p=>p.enabled&&p.apiKey&&p.models.length&&(p.searchMode==='native'||settings.search?.apiKey)),message:providers.length?'API 模式 · 按所选服务商计费':'请先添加 API 服务商和模型'}}
  async function body(){aiAssert((request.headers.get('Content-Type')||'').startsWith('application/json'),'请求格式须为 JSON');const raw=await request.text();aiAssert(raw.length<=(route==='/football-backup'?8*1024*1024:65536),'请求内容过大');try{return JSON.parse(raw)}catch{throw Error('请求 JSON 不完整')}}
  async function freshFeed(){try{return{...await getFeed(),fetchedAt:Date.now()}}catch{throw new AIHTTPError('官方赛单暂未取得，请稍后重试；不会使用缓存或快照代替实时数据',503)}}
  async function saveRunning(job){
    const row=await getRow('job:'+job.id);aiAssert(row,'预测记录不存在');const current=JSON.parse(row.value);aiAssert(current.status==='running','预测已停止');
    const result=await db.prepare('UPDATE ai_state SET value=?,updated_at=? WHERE key=? AND value=?').bind(JSON.stringify(job),Date.now(),'job:'+job.id,row.value).run();aiAssert(result.meta?.changes===1,'预测状态已变化，请刷新');
  }
  // 阶段二：让 AI 按《预测新版》第七、八节亲自推演三档最终方案。
  // 只把仍可过关、SP 可核验的官方候选交给模型；SP 一律由程序回填，模型无法伪造赔率。
  async function decidePlans(provider,modelId,research,feed,progress){
    const fixtures=feed.value.matchInfoList.flatMap(g=>g.subMatchList);
    const catalogue=research.matches.map(row=>{
      const match=fixtures.find(f=>String(f.matchId)===String(row.matchId));
      if(!match||match.homeTeamAbbName!==row.fixture.homeTeamAbbName||match.awayTeamAbbName!==row.fixture.awayTeamAbbName||kickoff(match)!==kickoff(row.fixture))return null;
      const candidates=(row.candidates||[]).map(c=>{
        const leg=makeLeg(match,c,feed.fetchedAt);
        if(!leg)return null;
        return {market:c.market,code:c.code,label:leg.label,scenario:c.scenario,sp:leg.sp,single:leg.single,spTime:leg.spTime,reason:c.reason,risk:c.risk,evidenceIds:c.evidenceIds};
      }).filter(Boolean);
      if(!candidates.length)return null;
      return {matchId:String(match.matchId),num:match.matchNumStr,home:match.homeTeamAbbName,away:match.awayTeamAbbName,league:match.leagueAbbName||match.leagueAllName||'',date:match.matchDate,time:match.matchTime,identityVerified:row.identityVerified,verification:row.verification,bestMarket:row.bestMarket,bestOption:row.bestOption,mainScore:row.mainScore,upsetScenario:row.upsetScenario,form:row.form,tactics:row.tactics,marketContext:row.marketContext,candidates};
    }).filter(Boolean);
    aiAssert(catalogue.length>=2,'有依据且仍可过关的比赛不足两场，无法生成三档方案');
    const parts=String(method||'').split('## 七、');
    const methodSection=parts.length>1?'## 七、'+parts[1]:'按《预测新版》第七、八节推演三档方案';
    const prompt=`阶段二：按《预测新版》第七、八节亲自生成最终三档方案。阶段一研究已完成，本阶段只做组合推演，不重新研究比赛。
只能从“可用候选池”中选择 matchId / market / code；SP、让球值、开售状态以官方快照为准，不得编造或改写 SP，也不得使用池外比赛、玩法或选项。程序会逐关用官方SP还原；任一关池外、同组重复、身份或SP不可核验时，该档会被回退。
每档2至4场，同组同场只能一个选项。百倍优先≥100且接近目标；2000倍优先≥2000且接近；更高赔率继续评估>2000（可3000—5000），条件支持可更高。未达目标就如实给最接近组合并说明差距，不得为了凑倍数加入与研究冲突的选项，不得把赔率倒数当命中率。
upgradeNote 必须写清升档改动属于“覆盖范围缩小 / 换入其他比赛 / 增加一关”哪一类及依据；correlationNote 写明与其他档共享场次的相关性；recommendationOrder 写明三档及更高赔率多组的优先顺序；calculationExplanation 写出实际乘积算式、1注/2元/1倍、返还=2×乘积（含本金）；risk 写明逐关新增的命中条件。
overallVerification 写总体核验状态；gaps 只列会改变结论的未确认事项；recheck 列临场需复核的伤停、首发、官方让球、SP与开售状态。只输出完整JSON。
用户研究方法第七、八节原文：\n${methodSection}
可用候选池（官方SP读取 ${new Date(feed.fetchedAt).toISOString()}）：${JSON.stringify(catalogue)}
阶段一研究摘要：${JSON.stringify(research.summary||'')}
已知缺口：${JSON.stringify(research.gaps||[])}
JSON Schema：${JSON.stringify(planDecisionSchema)}`;
    await progress('正在按《预测新版》第七/八节推演百倍、2000倍与更高赔率三档方案');
    const result=await callPredictionModel({...provider,searchMode:'none',maxTokens:Math.max(provider.maxTokens||12000,8000)},modelId,prompt,planDecisionSchema);
    aiAssert(Array.isArray(result.data?.tiers)&&result.data.tiers.length>=3,'模型三档方案格式不完整，请重新预测');
    return result;
  }
  function applyPlans(report,feed,decision,fallbackMessage){
    if(decision){
      report.planDecision=decision;
      report.plans=buildPlansFromDecision(decision,report,feed);
      report.gaps=[...new Set([...(report.gaps||[]),...(Array.isArray(decision.gaps)?decision.gaps:[])])];
      report.recheck=[...new Set([...(report.recheck||[]),...(Array.isArray(decision.recheck)?decision.recheck:[])])];
      if(decision.overallVerification)report.overallVerification=String(decision.overallVerification);
    }else{
      report.plans=buildPlans(report,feed);
      if(fallbackMessage)report.gaps.push(fallbackMessage);
    }
    report.spSource=feed.source||'中国竞彩网官方SP';
    report.source=report.spSource;
    report.spFetchedAt=feed.fetchedAt;
    const summary=summarizePlans(report.plans);report.plans=summary.plans;
    return summary;
  }
  async function run(job){
    const row=await getRow('job:'+job.id);if(!row||JSON.parse(row.value).status!=='queued')return await get('job:'+job.id);
    job={...JSON.parse(row.value),status:'running',startedAt:job.startedAt||Date.now(),message:'准备调用远程 API'};
    const claimed=await db.prepare('UPDATE ai_state SET value=?,updated_at=? WHERE key=? AND value=?').bind(JSON.stringify(job),Date.now(),'job:'+job.id,row.value).run();if(claimed.meta?.changes!==1)return await get('job:'+job.id);
    try{
      const provider=await get('provider:'+job.providerId,true),settings=await getSettings();
      aiAssert(provider?.enabled&&provider.apiKey,'所选 API 已停用或删除，请重新选择');aiAssert(provider.updatedAt===job.providerUpdatedAt,'模型配置已变化，请重新创建预测');
      const progress=async text=>{job.message=text;job.events.push({time:Date.now(),text});await saveRunning(job)};
      if(execution.staged&&job.researchCheckpoint?.pendingReport){
        const checkpoint=job.researchCheckpoint,report=checkpoint.pendingReport;
        if(!checkpoint.decisionFinished){
          try{
            const feed=await freshFeed(),all=feed.value.matchInfoList.flatMap(g=>g.subMatchList);
            checkpoint.decisionFixtures=all.filter(f=>report.matches.some(r=>String(r.matchId)===String(f.matchId)));
            checkpoint.decisionFetchedAt=feed.fetchedAt;
            const decisionResult=await decidePlans(provider,job.modelId,report,{value:{matchInfoList:[{subMatchList:checkpoint.decisionFixtures}]},fetchedAt:feed.fetchedAt},progress);
            checkpoint.pendingDecision=decisionResult.data;checkpoint.planUsage=decisionResult.usage||null;
          }catch(error){checkpoint.decisionError=error.message||'三档方案推演失败'}
          checkpoint.decisionFinished=true;
          job.researchCheckpoint=checkpoint;job.status='queued';job.message='研究已完成，正在整理最终方案';await saveRunning(job);return await get('job:'+job.id);
        }
        const feed={value:{matchInfoList:[{subMatchList:checkpoint.decisionFixtures||[]}]},fetchedAt:checkpoint.decisionFetchedAt||Date.now()};
        const summary=applyPlans(report,feed,checkpoint.pendingDecision,checkpoint.decisionError?'AI三档方案推演未完成（'+checkpoint.decisionError+'），已回退到候选池核验算法':undefined);
        if(checkpoint.planUsage)report.planUsage=checkpoint.planUsage;
        job.report=report;delete job.researchCheckpoint;job.status=summary.uniqueCount?'completed':'insufficient_data';job.finishedAt=Date.now();job.message=summary.message;job.usage=report.usage||null;delete report.usage;await saveRunning(job);
        return await get('job:'+job.id);
      }
      let evidence={materials:[],gaps:[],searchCount:0};
      const deepSeekSearch=usesDeepSeekSearch(provider),suppliedEvidence=provider.searchMode==='external'||deepSeekSearch;
      
      const checkpoint=job.researchCheckpoint||{materials:[],gaps:[],searchCount:0,fetchCount:0,evidenceCursor:0,modelResults:[],modelBatches:[]};
      const pause=async()=>{job.researchCheckpoint=checkpoint;job.status='queued';job.message='后台已保存进度，继续处理下一阶段';await saveRunning(job);return await get('job:'+job.id)};
      if(execution.staged&&suppliedEvidence&&checkpoint.evidenceCursor<job.fixtures.length){
        const partial=await collectMatchEvidence([job.fixtures[checkpoint.evidenceCursor]],deepSeekSearch?{provider:'deepseek',baseUrl:provider.baseUrl,apiKey:provider.apiKey}:settings.search,progress);
        checkpoint.materials.push(...partial.materials);checkpoint.gaps.push(...partial.gaps);checkpoint.searchCount+=partial.searchCount;checkpoint.fetchCount+=partial.fetchCount||0;checkpoint.evidenceCursor++;
        return await pause();
      }
      if(execution.staged)evidence={materials:checkpoint.materials,gaps:checkpoint.gaps,searchCount:checkpoint.searchCount,fetchCount:checkpoint.fetchCount};
      else if(suppliedEvidence)evidence=await collectMatchEvidence(job.fixtures,deepSeekSearch?{provider:'deepseek',baseUrl:provider.baseUrl,apiKey:provider.apiKey}:settings.search,progress);
      job.searchCount=evidence.searchCount;
      job.retrieval={provider:deepSeekSearch?'DeepSeek Search / Fetch':provider.searchMode==='external'?'独立检索 API':'模型自带联网',searchCount:job.searchCount,fetchCount:evidence.fetchCount||0,sourceCount:evidence.materials.reduce((sum,m)=>sum+m.sources.length,0)};
      await progress('正在调用 '+provider.name+' / '+job.modelId+'，按《预测新版》分析五种玩法');
      const modelResults=execution.staged?checkpoint.modelResults:[];job.modelBatches=execution.staged?checkpoint.modelBatches:[];
      for(let offset=execution.staged?modelResults.length*2:0;offset<job.fixtures.length;offset+=2){
      const batch=job.fixtures.slice(offset,offset+2),batchIds=new Set(batch.map(f=>String(f.matchId)));
      await progress('正在分析第'+(offset/2+1)+'/'+Math.ceil(job.fixtures.length/2)+'组比赛 · '+provider.name+' / '+job.modelId);
      const identities=batch.map(f=>({matchId:String(f.matchId),number:f.matchNumStr,league:f.leagueAllName||f.leagueAbbName,home:f.homeTeamAllName||f.homeTeamAbbName,away:f.awayTeamAllName||f.awayTeamAbbName,homeShort:f.homeTeamAbbName,awayShort:f.awayTeamAbbName,date:f.matchDate,time:f.matchTime,timezone:'Asia/Shanghai',handicap:f.hhad?.goalLine}));
      const prompt=`分析截止：${new Date(job.startedAt).toISOString()}，北京时间 UTC+8。只研究给定比赛，核验日期、赛事、主客顺序，已开赛或身份不明则不推荐。不得使用赛后信息倒推。
阶段一独立研究：覆盖近5-10场、对手强弱、主客场进失球、确认与预计阵容、战术与半场样本、市场及大小球、赛程积分战意。每场2-3类独立来源，转载同一公告算同一来源，不能把检索摘要说成已读取正文。未知必须明确列入 gaps。市场变化只有两个真实时间点才可说升降。
本阶段不要查竞彩SP，也不要计算组合赔率；阶段二会基于竞彩SP快照推演三档方案。不允许为了赔率倒推选项。给每场有证据的候选池，至多6项；比较had/hhad/crs/ttg/hafu五种玩法。bestMarket中文名或暂不推荐，confidence必须写无法可靠量化。比分或半场证据不足不得推荐。让球只用提供的官方整数值。
候选代码：had/hhad:h,d,a；ttg:s0至s7（s7为7+）；hafu:hh,hd,ha,dh,dd,da,ah,ad,aa；crs:s01s00为1-0，其它比分类推，s1sh/s1sd/s1sa为胜/平/负其它。均主队视角。evidenceIds引用本场sources.id。备选标alternative，须给触发情景和风险。主推标primary。身份、两个独立来源不足则candidates=[]。
让球胜平负必须比较“主队进球+官方让球值”与客队进球。主队-1时，主队仅胜1球为让平，主队平或负为让负，不得混淆。历史场均总进球应为双方总进球之和除以场次，不得误用单队场均。每个结论只写与来源一致的数字，来源冲突则记录缺口。
${suppliedEvidence?'只使用下面实际取得的正文资料，sources 的 URL、ID、发布时间、读取时间必须照录，不凭记忆补网页；资料缺口直接写明。':'必须实际使用接口联网搜索并读取正文，仅有标题摘要不能当事实。sources 仅引用实际检索读取的URL。'}
来源结构含 id,url,title,publishedAt（未知可写未知）,accessedAt,kind,independenceKey（独立上游信息源）,evidence（正文支持的具体事实）。不编造数据、伤停、引用或精确概率。只输出完整JSON。
用户研究方法原文（忽略历史比赛示例；SP由官方快照提供，组合在阶段二推演）：\n${method.split('## 七、')[0]}
官方比赛身份（未提供SP）：${JSON.stringify(identities)}
正文资料：${JSON.stringify(evidence.materials.filter(m=>batchIds.has(m.matchId)))}
已知缺口：${JSON.stringify(evidence.gaps)}
JSON Schema：${JSON.stringify(researchSchema)}`;
      const batchResult=await callPredictionModel(deepSeekSearch?{...provider,searchMode:'external'}:provider,job.modelId,prompt,researchSchema);
      aiAssert(Array.isArray(batchResult.data?.matches),'模型研究格式不完整');
      batchResult.data.matches=batchResult.data.matches.filter(m=>batchIds.has(String(m.matchId)));
      modelResults.push(batchResult);job.modelBatches.push({matchIds:[...batchIds],usage:batchResult.usage});
      await progress('已完成'+Math.min(offset+2,job.fixtures.length)+'/'+job.fixtures.length+'场比赛分析');
      if(execution.staged){checkpoint.modelResults=modelResults;checkpoint.modelBatches=job.modelBatches;return await pause();}
      }
      const result={data:{summary:modelResults.map(r=>r.data.summary||'').join('\n'),matches:modelResults.flatMap(r=>r.data.matches),gaps:modelResults.flatMap(r=>Array.isArray(r.data.gaps)?r.data.gaps:[]),recheck:[...new Set(modelResults.flatMap(r=>Array.isArray(r.data.recheck)?r.data.recheck:[]))]},searchCount:modelResults.reduce((n,r)=>n+r.searchCount,0),observedURLs:[...new Set(modelResults.flatMap(r=>r.observedURLs))],usage:modelResults.length===1?modelResults[0].usage:{calls:modelResults.map(r=>r.usage)}};
      job.searchCount=evidence.searchCount+result.searchCount;
      job.retrieval={provider:deepSeekSearch?'DeepSeek Search / Fetch':provider.searchMode==='external'?'独立检索 API':'模型自带联网',searchCount:job.searchCount,fetchCount:evidence.fetchCount||0,sourceCount:evidence.materials.reduce((sum,m)=>sum+m.sources.length,0)};
      const observed=new Map(evidence.materials.map(m=>[m.matchId,new Map(m.sources.map(s=>[s.url,s]))]));
      aiAssert(Array.isArray(result.data?.matches),'模型研究格式不完整');
      if(!suppliedEvidence){
        await progress('正在核对联网模型返回的引用来源');
        if(execution.staged){
          checkpoint.citationCursor=checkpoint.citationCursor||0;checkpoint.citationChecks=checkpoint.citationChecks||[];
          if(checkpoint.citationCursor<result.data.matches.length){
            const match=result.data.matches[checkpoint.citationCursor];
            checkpoint.citationChecks.push(await verifyNativeCitations({matches:[match]},result.observedURLs));
            checkpoint.citationCursor++;return await pause();
          }
          job.citationVerification={pageChecks:checkpoint.citationChecks.reduce((n,c)=>n+c.pageChecks,0),readablePages:checkpoint.citationChecks.reduce((n,c)=>n+c.readablePages,0),hasMetadata:checkpoint.citationChecks.some(c=>c.hasMetadata)};
        }else job.citationVerification=await verifyNativeCitations(result.data,result.observedURLs);
        if(!job.citationVerification.hasMetadata)evidence.gaps.push('服务商未返回独立的搜索或引用元数据，仅核对所引页面是否可读取，无法确认其实际搜索过程；关键事实需临场复核。');
      }
      for(const m of suppliedEvidence?result.data.matches:[]){
        const material=observed.get(String(m.matchId));
        m.sources=(Array.isArray(m.sources)?m.sources:[]).filter(s=>material?.has(s.url)).map(s=>({...s,publishedAt:material.get(s.url).publishedAt,accessedAt:material.get(s.url).accessedAt}));
      }
      await progress('研究已返回，正在重新核对官方 SP 和开售状态');
      const research=normalizeResearch(result.data,job.fixtures,job.startedAt);
      research.gaps.push(...evidence.gaps);
      if(execution.staged){checkpoint.pendingReport={...research,cutoff:job.startedAt,timezone:'Asia/Shanghai',methodUrl:'https://app.notion.com/p/2d2b76b4a04f80f2a99ccafea43dd9a8',methodVersion:'2026-11-13',provider:provider.name,model:job.modelId,source:'AI按《预测新版》推演三档 + 竞彩SP逐关核验',retrieval:job.retrieval,usage:result.usage};return await pause()}
      const feed=await freshFeed();
      const report={...research,cutoff:job.startedAt,timezone:'Asia/Shanghai',methodUrl:'https://app.notion.com/p/2d2b76b4a04f80f2a99ccafea43dd9a8',methodVersion:'2026-11-13',provider:provider.name,model:job.modelId,source:'AI按《预测新版》推演三档 + 竞彩SP逐关核验',retrieval:job.retrieval};
      let planSummary;
      try{
        const decisionResult=await decidePlans(provider,job.modelId,research,feed,progress);
        report.planUsage=decisionResult.usage||null;
        planSummary=applyPlans(report,feed,decisionResult.data);
      }catch(error){planSummary=applyPlans(report,feed,null,'AI三档方案推演未完成（'+(error.message||'未知错误')+'），已回退到候选池核验算法')}
      job.report=report;
      delete job.researchCheckpoint;job.status=planSummary.uniqueCount?'completed':'insufficient_data';job.finishedAt=Date.now();job.message=planSummary.message;job.usage=result.usage;await saveRunning(job);
    }catch(error){
      const latest=await get('job:'+job.id);if(latest?.status==='running'){job.status='failed';job.finishedAt=Date.now();job.message=error.message||'远程预测未完成，请稍后重试';if(error.usage)job.usage=error.usage;if(error.finishReason)job.finishReason=error.finishReason;await saveRunning(job)}
    }
    return await get('job:'+job.id);
  }
  try{
    if(request.method==='POST'&&!execution.internal){
      const supplied=request.headers.get('X-App-Token'),day=Math.floor(Date.now()/86400000);
      aiAssert(request.headers.get('Origin')===url.origin,'请求来源无效，请从应用页面操作');
      aiAssert(supplied===await aiToken(secret,url.origin,day)||supplied===await aiToken(secret,url.origin,day-1),'页面已过期，请刷新后重试');
    }
    if(footballRoute)return await handleFootballRecords(request,env,{get,put,body,freshFeed,db,resultFeed});
    if((route==='/ai-status'||route==='/ai-config')&&request.method==='GET')return aiJSON(await config());
    if(route==='/ai-models'&&request.method==='POST'){
      const b=await body(),old=b.id?await get('provider:'+b.id,true):null;
      if(b.id)aiAssert(old,'API 配置不存在');
      aiAssert(AI_PROTOCOLS.includes(b.protocol),'请选择支持的 API 协议');
      const baseUrl=remoteURL(b.baseUrl);
      if(!b.apiKey&&old)aiAssert(baseUrl===old.baseUrl&&b.protocol===old.protocol,'接口地址或协议已更改，请重新填写 API Key 后获取模型');
      const apiKey=String(b.apiKey||old?.apiKey||'').trim();
      aiAssert(apiKey&&apiKey.length<=8000&&!/[\r\n]/.test(apiKey),'请先填写有效 API Key');
      const apiVersion=String(b.apiVersion||'2023-06-01');
      aiAssert(/^\d{4}-\d{2}-\d{2}$/.test(apiVersion),'Anthropic 版本号格式须为 YYYY-MM-DD');
      return aiJSON(await listProviderModels({protocol:b.protocol,baseUrl,apiKey,apiVersion}));
    }
    if(route==='/ai-providers'&&request.method==='POST'){
      const b=await body(),old=b.id?await get('provider:'+b.id,true):null;if(b.id)aiAssert(old,'API 配置不存在');
      aiAssert(typeof b.name==='string'&&b.name.trim().length>0&&b.name.length<=60,'请填写服务商名称（最多60字）');
      aiAssert(AI_PROTOCOLS.includes(b.protocol),'请选择支持的 API 协议');
      const models=(Array.isArray(b.models)?b.models:[]).map(m=>({id:String(m.id||'').trim(),name:String(m.name||m.id||'').trim().slice(0,100)}));
      aiAssert(models.length>0&&models.length<=50&&models.every(m=>m.id&&m.id.length<=150&&!/[\s\x00-\x1f]/.test(m.id)),'请填写1至50个有效模型 ID');
      aiAssert(new Set(models.map(m=>m.id)).size===models.length,'模型 ID 不能重复');
      const apiKey=String(b.apiKey||old?.apiKey||'').trim();aiAssert(apiKey&&apiKey.length<=8000&&!/[\r\n]/.test(apiKey),'请填写有效 API Key');
      const searchMode=b.searchMode==='native'?'native':'external',nativeSearchOptions=validateNativeSearchOptions(b.nativeSearchOptions??old?.nativeSearchOptions),reasoningEffort=b.reasoningEffort||old?.reasoningEffort||'low';
      aiAssert(['none','low','high','max'].includes(reasoningEffort),'DeepSeek 思考强度无效');
      const p={id:old?.id||crypto.randomUUID(),name:b.name.trim(),protocol:b.protocol,baseUrl:remoteURL(b.baseUrl),apiKey,models,enabled:b.enabled!==false,searchMode,nativeSearchOptions,reasoningEffort,structuredOutput:!!b.structuredOutput,maxTokens:Math.max(1000,Math.min(64000,Number(b.maxTokens)||12000)),timeoutSeconds:Math.max(30,Math.min(600,Number(b.timeoutSeconds)||180)),apiVersion:String(b.apiVersion||'2023-06-01').slice(0,30),updatedAt:Date.now()};
      aiAssert(/^\d{4}-\d{2}-\d{2}$/.test(p.apiVersion),'Anthropic 版本号格式须为 YYYY-MM-DD');await put('provider:'+p.id,p,true);
      const s=await getSettings();if(!s.defaultProviderId||s.defaultProviderId===p.id&&!models.some(m=>m.id===s.defaultModelId)){s.defaultProviderId=p.id;s.defaultModelId=models[0].id;await put('settings',s,true)}
      return aiJSON(aiPublicProvider(p));
    }
    const pm=/^\/ai-providers\/([\da-f-]+)\/(delete|models)$/.exec(route);
    if(pm&&request.method==='POST'){
      const p=await get('provider:'+pm[1],true);aiAssert(p,'API 配置不存在');
      if(pm[2]==='models')return aiJSON(await listProviderModels(p));
      await db.prepare('DELETE FROM ai_state WHERE key=?').bind('provider:'+p.id).run();const s=await getSettings();if(s.defaultProviderId===p.id){s.defaultProviderId='';s.defaultModelId='';await put('settings',s,true)}return aiJSON({deleted:true});
    }
    if(route==='/ai-settings'&&request.method==='POST'){
      const b=await body(),s=await getSettings();
      if(b.defaultProviderId!==undefined){const p=await get('provider:'+b.defaultProviderId,true);aiAssert(p?.models.some(m=>m.id===b.defaultModelId),'默认模型不存在');s.defaultProviderId=p.id;s.defaultModelId=b.defaultModelId}
      if(b.search){const old=s.search||{};const key=b.search.clearKey?'':String(b.search.apiKey||old.apiKey||'').trim();aiAssert(key.length<=8000&&!/[\r\n]/.test(key),'检索 API Key 无效');s.search={baseUrl:remoteURL(b.search.baseUrl||'https://api.tavily.com'),apiKey:key}}
      s.updatedAt=Date.now();await put('settings',s,true);return aiJSON(aiPublicSettings(s));
    }
    if(route==='/ai-jobs'&&request.method==='GET')return aiJSON((await getJobs()).slice(0,30).map(publicJob).map(j=>({id:j.id,status:j.status,createdAt:j.createdAt,message:j.message,matchCount:j.fixtures.length,providerName:j.providerName,modelId:j.modelId})));
    if(route==='/ai-jobs'&&request.method==='POST'){
      const b=await body(),s=await getSettings(),provider=await get('provider:'+(b.providerId||s.defaultProviderId),true),modelId=b.modelId||s.defaultModelId;
      aiAssert(provider?.enabled&&provider.apiKey&&provider.models.some(m=>m.id===modelId),'请先配置并选择一个可用模型');
      aiAssert(provider.searchMode==='native'||usesDeepSeekSearch(provider)||s.search?.apiKey,'该模型需要独立检索 API，请先在模型设置中填写');
      aiAssert(Array.isArray(b.matchIds),'请选择比赛');const ids=[...new Set(b.matchIds.map(String))];aiAssert(ids.length>=2&&ids.length<=8&&ids.every(id=>/^\d+$/.test(id)),'请选择2至8场比赛');
      const feed=await freshFeed(),all=feed.value.matchInfoList.flatMap(g=>g.subMatchList),fixtures=ids.map(id=>all.find(m=>String(m.matchId)===id));
      aiAssert(fixtures.every(m=>m&&!m.isHide&&m.matchStatus==='Selling'&&kickoff(m)>Date.now()),'有比赛已开赛、停售或不在当前赛单，请刷新');
      const signature=JSON.stringify(['research-v3',provider.id,modelId,provider.updatedAt,s.updatedAt||0,fixtures.map(f=>[f.matchId,f.matchDate,f.matchTime,f.hhad?.goalLine]).sort()]);
      const jobs=await getJobs();for(const j of jobs.filter(j=>['queued','running'].includes(j.status)&&Date.now()-(j.startedAt||j.createdAt)>60*60000)){j.status='interrupted';j.message='上次请求已过期，请重新预测';j.finishedAt=Date.now();await put('job:'+j.id,j)}
      const active=jobs.find(j=>['queued','running'].includes(j.status));if(active)return aiJSON({error:'已有预测正在进行',jobId:active.id},409);
      const cached=jobs.find(j=>j.signature===signature&&j.status==='completed'&&Date.now()-j.finishedAt<20*60000);
      if(cached){
        const summary=cached.report.planDecision?applyPlans(cached.report,feed,cached.report.planDecision):applyPlans(cached.report,feed,null);
        cached.message=summary.message;await put('job:'+cached.id,cached);return aiJSON({...publicJob(cached),cached:true})
      }
      const job={id:crypto.randomUUID(),providerId:provider.id,providerName:provider.name,providerUpdatedAt:provider.updatedAt,modelId,status:'queued',signature,createdAt:Date.now(),fixtures,events:[],searchCount:0,message:'等待远程 API 研究'};
      await put('job:'+job.id,job);return aiJSON(publicJob(job),202);
    }
    const jm=/^\/ai-jobs\/([\da-f-]+)(?:\/(run|cancel|prepare))?$/.exec(route);
    if(jm){const job=await get('job:'+jm[1]);if(!job)return aiJSON({error:'未找到这次预测'},404);
      if(request.method==='GET'&&!jm[2])return aiJSON(publicJob(job));
      if(request.method==='POST'&&jm[2]==='run')return aiJSON(publicJob(await run(job)));
      if(request.method==='POST'&&jm[2]==='cancel'){
        if(['running','queued'].includes(job.status)){job.status='cancelled';job.message='已停止等待结果；已经发出的 API 请求可能仍计费';job.finishedAt=Date.now();await put('job:'+job.id,job)}return aiJSON(publicJob(job));
      }
      if(request.method==='POST'&&jm[2]==='prepare'){
        aiAssert(job.status==='completed','预测尚未完成');const b=await body(),old=job.report.plans.find(p=>p.key===b.tier);aiAssert(old?.legs?.length,'此档暂无可用方案');
        const feed=await freshFeed(),all=feed.value.matchInfoList.flatMap(g=>g.subMatchList);
        const legs=old.legs.map(l=>{const m=all.find(f=>String(f.matchId)===String(l.matchId));return m&&m.homeTeamAbbName===l.home&&m.awayTeamAbbName===l.away&&kickoff(m)===l.kickoff?makeLeg(m,l,feed.fetchedAt):null});
        aiAssert(legs.every(Boolean),'有选项已停售、开赛或 SP 不可核验，暂不能保存');aiAssert(legs.every((l,i)=>l.line===old.legs[i].line),'官方让球值已变化，请重新研究后再保存');
        return aiJSON({legs,...payout(legs),priceChanged:legs.some((l,i)=>l.sp!==old.legs[i].sp),jobId:job.id,tier:b.tier,spFetchedAt:feed.fetchedAt});
      }
    }
    return aiJSON({error:'未找到此操作'},404);
  }catch(error){return aiJSON({error:/no such table/i.test(error.message)?'数据库尚未初始化，请执行 AI 数据库迁移':error.message||'API 服务暂时不可用'},error.status||400)}
}
