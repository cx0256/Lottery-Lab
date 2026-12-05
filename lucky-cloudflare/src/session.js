(() => {
  const nativeFetch=window.fetch.bind(window);
  let redirecting=false;
  window.fetch=async(...args)=>{
    const response=await nativeFetch(...args);
    const url=new URL(args[0] instanceof Request?args[0].url:args[0],location.href);
    if(response.status===401&&url.origin===location.origin&&!redirecting){redirecting=true;location.assign('./login')}
    return response;
  };
  document.addEventListener('DOMContentLoaded',async()=>{
    if(location.pathname==='/ai-settings.html'){
      const slot=document.getElementById('accountSlot')||document.body;
      const form=document.createElement('form');form.action='./logout';form.method='post';
      const button=document.createElement('button');button.type='submit';button.className='alt';button.textContent='退出登录';form.append(button);slot.append(form);
    }
    const card=document.getElementById('backupCard');
    if(!card)return;
    const description=document.createElement('p');description.className='muted';description.textContent='每天08:30自动生成记录快照，保留14天。与主记录同库，建议另行下载保存。';card.append(description);
    const container=document.createElement('div');card.append(container);
    const backupButton=document.createElement('button');backupButton.className='alt';backupButton.textContent='立即同步并生成快照';card.append(backupButton);
    backupButton.onclick=async()=>{backupButton.disabled=true;try{const r=await fetch('./cloud-maintenance',{method:'POST'}),data=await r.json();if(!r.ok)throw Error(data.error||'生成快照失败');description.textContent='本次记录快照已生成。'+(data.synced?.errors?.length||data.synced?.error?'赛果数据源暂不可用，尚未完成的比赛仍保留待核验状态。':'赛果同步已执行。')+' 请刷新页面查看快照下载。'}catch(e){description.textContent=e.message}finally{backupButton.disabled=false}};
    try{
      const response=await fetch('./cloud-backups');if(!response.ok)return;const rows=await response.json();
      if(!rows.length){container.textContent='尚无每日快照，首次定时执行后显示。';return}
      for(const row of rows){const link=document.createElement('a');link.href='./cloud-backups/'+encodeURIComponent(row.date);link.textContent=row.date+' 快照下载';link.style.cssText='display:inline-block;margin:6px 16px 6px 0';container.append(link)}
    }catch{container.textContent='每日快照列表暂未取得，仍可使用上方手动下载备份。'}
  });
})();
