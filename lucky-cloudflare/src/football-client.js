(function(){
 let token='',configPromise=null;
 async function configure(){if(!configPromise)configPromise=fetch('./ai-status',{cache:'no-store',signal:AbortSignal.timeout(15000)}).then(r=>r.json()).then(s=>{if(!s.token)throw Error(s.message||'数据服务尚未就绪');token=s.token;return s}).catch(e=>{configPromise=null;throw e});return configPromise}
 async function api(path,body){if(body!==undefined)await configure();const r=await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(path.includes('/sync')?180000:30000),...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json','X-App-Token':token},body:JSON.stringify(body)})});let d;try{d=await r.json()}catch{throw Error('数据库服务暂时不可用，请稍后重试')}if(!r.ok){const e=Error(d.error||'请求未完成');e.code=d.code;e.data=d;throw e}return d}
 const RESULT_API='https://webapi.sporttery.cn/gateway/uniform/football/getUniformMatchResultV1.qry?';
 async function syncDirectResults(dates){
  const list=[...new Set((dates||[]).filter(d=>/^20\d{2}-\d{2}-\d{2}$/.test(String(d))))].sort().reverse().slice(0,12);
  let imported=0,updated=0;const errors=[];
  for(const date of list){
   try{
    const query=new URLSearchParams({matchBeginDate:date,matchEndDate:date,leagueId:'',pageSize:'100',pageNo:'1',isFix:'0',matchPage:'1',pcOrWap:'1'});
    const response=await fetch(RESULT_API+query,{cache:'no-store',signal:AbortSignal.timeout(20000)});
    if(!response.ok)throw Error('官方接口返回 '+response.status);
    const data=await response.json();
    if(!data.success||!Array.isArray(data.value?.matchResult))throw Error('官方赛果格式异常');
    const saved=await api('./football-results/import',{date,rows:data.value.matchResult});
    imported++;updated+=Number(saved.updatedResults||0);
   }catch(error){errors.push(date+'：'+(error.message||'未取得'))}
  }
  return{dates:imported,updated,errors};
 }
 function changed(){try{localStorage.setItem('football-records-updated',String(Date.now()))}catch{}window.dispatchEvent(new Event('football-records-updated'))}
 async function migrate(){let legacy=[];try{legacy=JSON.parse(localStorage.getItem('football-plans-v1')||'[]')}catch{}if(!Array.isArray(legacy)||!legacy.length)return 0;let count=0;for(let i=0;i<legacy.length;i+=50)count+=(await api('./football-plans/import',{plans:legacy.slice(i,i+50)})).imported;return count}
 async function save(body){const d=await api('./football-plans',body);changed();return d}
 async function removePlan(id){
  await configure();
  const r=await fetch('./football-plans/'+encodeURIComponent(id),{method:'DELETE',cache:'no-store',headers:{'X-App-Token':token},signal:AbortSignal.timeout(30000)});
  let d;try{d=await r.json()}catch{throw Error('数据库服务暂时不可用，请稍后重试')}
  if(!r.ok){const e=Error(d.error||'删除未完成');e.code=d.code;e.data=d;throw e}
  changed();return d;
 }
 async function backup(){const r=await fetch('./football-backup',{cache:'no-store'});if(!r.ok)throw Error('备份暂未取得');const blob=await r.blob(),a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download='足球方案备份-'+new Date().toISOString().slice(0,10)+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
 async function restore(file){if(file.size>8*1024*1024)throw Error('备份文件超过8MB，请分批恢复');let data;try{data=JSON.parse(await file.text())}catch{throw Error('请选择有效的JSON备份文件')}const r=await api('./football-backup',data);changed();return r}
 const manualResult=(matchId,score,half)=>api('./football-results/manual',{matchId,score,half});
 window.FootballCloud={api,configure,migrate,save,removePlan,backup,restore,changed,syncDirectResults,manualResult};
})();
