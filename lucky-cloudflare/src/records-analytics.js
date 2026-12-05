const escHtml = v => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

export function shanghaiYearMonth(timestamp) {
  const value = Number(timestamp);
  if (!Number.isFinite(value) || value <= 0) return null;
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit'
  }).format(new Date(value));
}

export function recentMonthKeys(now = Date.now(), count = 6) {
  const ym = shanghaiYearMonth(now) || '2026-01';
  let [year, month] = ym.split('-').map(Number);
  const keys = [];
  for (let i = 0; i < count; i++) {
    keys.unshift(String(year) + '-' + String(month).padStart(2, '0'));
    month--;
    if (month < 1) {
      month = 12;
      year--;
    }
  }
  return keys;
}

export function computeMonthlyTrend(bets = [], draws = {}, settleFn, now = Date.now(), count = 6) {
  const keys = recentMonthKeys(now, count);
  const buckets = new Map(keys.map(ym => [ym, { ym, label: ym.slice(5) + '月', spent: 0, returned: 0, count: 0 }]));
  for (const bet of Array.isArray(bets) ? bets : []) {
    const ym = shanghaiYearMonth(bet?.time);
    if (!ym || !buckets.has(ym)) continue;
    const bucket = buckets.get(ym);
    const rows = Array.isArray(bet.rows) ? bet.rows : [];
    bucket.spent += 2 * rows.length;
    bucket.count += 1;
    if (typeof settleFn === 'function') {
      const settled = settleFn(rows, draws?.[bet.issue], bet.issue);
      bucket.returned += Number(settled?.confirmed || 0);
    }
  }
  const items = keys.map(ym => {
    const b = buckets.get(ym);
    return {
      ...b,
      returned: Math.round(b.returned * 100) / 100,
      net: Math.round((b.returned - b.spent) * 100) / 100,
      rate: b.spent > 0 ? Math.round((b.returned / b.spent) * 1000) / 10 : null
    };
  });
  const maxVal = Math.max(10, ...items.flatMap(item => [item.spent, item.returned]));
  const totalSpent = items.reduce((sum, item) => sum + item.spent, 0);
  const totalReturned = Math.round(items.reduce((sum, item) => sum + item.returned, 0) * 100) / 100;
  return { items, maxVal, totalSpent, totalReturned };
}

export function renderMonthlyTrendHTML(trend) {
  if (!trend || !trend.items?.length || trend.totalSpent === 0) return '';
  const width = 540, height = 136, topPad = 20, bottomPad = 26, chartH = height - topPad - bottomPad;
  const step = width / trend.items.length;
  const bars = trend.items.map((item, idx) => {
    const cx = idx * step + step / 2;
    const spentH = item.spent > 0 ? Math.max(3, Math.round((item.spent / trend.maxVal) * chartH)) : 0;
    const retH = item.returned > 0 ? Math.max(3, Math.round((item.returned / trend.maxVal) * chartH)) : 0;
    const baseY = topPad + chartH;
    const spentX = Math.round(cx - 13);
    const retX = Math.round(cx + 2);
    return (
      '<g>' +
      '<line x1="' + Math.round(cx - 18) + '" y1="' + baseY + '" x2="' + Math.round(cx + 18) + '" y2="' + baseY + '" stroke="currentColor" stroke-opacity="0.14" stroke-width="1"/>' +
      (spentH ? '<rect x="' + spentX + '" y="' + (baseY - spentH) + '" width="11" height="' + spentH + '" rx="3.5" fill="var(--brand)" fill-opacity="0.82"/>' : '') +
      (retH ? '<rect x="' + retX + '" y="' + (baseY - retH) + '" width="11" height="' + retH + '" rx="3.5" fill="var(--good)"/>' : '') +
      (item.spent > 0 ? '<text x="' + cx.toFixed(1) + '" y="' + Math.max(12, baseY - Math.max(spentH, retH) - 5) + '" text-anchor="middle" font-size="10" fill="currentColor" fill-opacity="0.72">' + item.spent + '/' + item.returned + '</text>' : '') +
      '<text x="' + cx.toFixed(1) + '" y="' + (height - 8) + '" text-anchor="middle" font-size="11" fill="currentColor" fill-opacity="0.75">' + escHtml(item.label) + '</text>' +
      '</g>'
    );
  }).join('');
  const net = Math.round((trend.totalReturned - trend.totalSpent) * 100) / 100;
  const netLabel = (net >= 0 ? '+' : '') + net + ' 元';
  return (
    '<section class="card trend-card" aria-label="近6个月快乐8投入与奖金趋势">' +
    '<div class="trend-card__head"><div><h3>近 6 个月收支趋势</h3><small>投入 ' + trend.totalSpent + ' 元 · 已核奖金 ' + trend.totalReturned + ' 元 · 净值 ' + netLabel + '</small></div>' +
    '<div class="trend-legend"><span><i class="dot-spent"></i>投入</span><span><i class="dot-ret"></i>奖金</span></div></div>' +
    '<svg class="trend-svg" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="近6个月投入与已核奖金柱状图">' + bars + '</svg>' +
    '</section>'
  );
}

export function computeModelLeaderboard(jobs = [], primaryRows = [], plans = []) {
  const jobMap = new Map();
  const buckets = new Map();
  const ensure = (provider, model) => {
    const p = String(provider || '').trim();
    const m = String(model || '未知模型').trim() || '未知模型';
    const key = p + '::' + m;
    if (!buckets.has(key)) {
      buckets.set(key, {
        key, provider: p, model: m,
        label: p ? p + ' / ' + m : m,
        jobCount: 0, correct: 0, incorrect: 0, pending: 0, decided: 0, hitRate: null,
        savedPlans: 0, wonPlans: 0
      });
    }
    return buckets.get(key);
  };

  for (const job of Array.isArray(jobs) ? jobs : []) {
    if (!job?.id) continue;
    const provider = job.providerName || job.report?.provider || '';
    const model = job.modelId || job.report?.model || '';
    jobMap.set(job.id, { provider, model });
    if (job.report || job.status === 'completed') {
      ensure(provider, model).jobCount++;
    }
  }

  for (const row of Array.isArray(primaryRows) ? primaryRows : []) {
    const meta = jobMap.get(row?.jobId) || {};
    const provider = row?.provider || meta.provider || '';
    const model = row?.model || meta.model || '未知模型';
    const b = ensure(provider, model);
    if (row.state === 'correct') b.correct++;
    else if (row.state === 'incorrect') b.incorrect++;
    else b.pending++;
    b.decided = b.correct + b.incorrect;
    b.hitRate = b.decided > 0 ? Math.round((b.correct / b.decided) * 1000) / 10 : null;
  }

  for (const plan of Array.isArray(plans) ? plans : []) {
    if (plan?.source !== 'ai' && !plan?.model) continue;
    const b = ensure(plan.provider || '', plan.model || '未知模型');
    b.savedPlans++;
    if (plan.settlement?.state === 'won') b.wonPlans++;
  }

  return [...buckets.values()]
    .filter(b => b.jobCount > 0 || b.decided > 0 || b.pending > 0 || b.savedPlans > 0)
    .sort((a, b) => {
      if (a.hitRate !== null && b.hitRate !== null && b.hitRate !== a.hitRate) return b.hitRate - a.hitRate;
      if (a.hitRate !== null && b.hitRate === null) return -1;
      if (a.hitRate === null && b.hitRate !== null) return 1;
      return (b.decided - a.decided) || (b.jobCount - a.jobCount);
    });
}

export function renderModelLeaderboardHTML(rows) {
  if (!Array.isArray(rows) || !rows.length) return '';
  return (
    '<div class="model-board">' +
    '<h2 class="aux-heading">模型胜率排行榜（主推去重）</h2>' +
    '<div class="model-board__list">' +
    rows.map((row, idx) => {
      const rateText = row.hitRate !== null ? row.hitRate.toFixed(1) + '%' : '待结算';
      const barWidth = row.hitRate !== null ? Math.max(4, Math.min(100, row.hitRate)) : 0;
      const detail = '命中 ' + row.correct + ' / 已判 ' + row.decided +
        (row.pending ? ' · 待定 ' + row.pending : '') +
        (row.jobCount ? ' · ' + row.jobCount + ' 次预测' : '') +
        (row.savedPlans ? ' · 方案全中 ' + row.wonPlans + '/' + row.savedPlans : '');
      return (
        '<div class="model-board__item">' +
        '<div class="model-board__top">' +
        '<span class="model-board__rank">#' + (idx + 1) + '</span>' +
        '<strong class="model-board__name">' + escHtml(row.label) + '</strong>' +
        '<span class="model-board__rate ' + (row.hitRate !== null && row.hitRate >= 55 ? 'is-good' : '') + '">' + rateText + '</span>' +
        '</div>' +
        '<div class="model-board__bar"><i style="width:' + barWidth + '%"></i></div>' +
        '<small class="model-board__meta">' + escHtml(detail) + '</small>' +
        '</div>'
      );
    }).join('') +
    '</div></div>'
  );
}

export function isTransientSaveError(error) {
  const msg = String(error?.message || '');
  if (/格式无效|登录|未授权|401|403/.test(msg)) return false;
  return true;
}

export function mergeOutboxBets(remoteBets = [], outboxBets = []) {
  const remoteIds = new Set((remoteBets || []).map(b => b?.id).filter(Boolean));
  const pending = (outboxBets || [])
    .filter(b => b?.id && !remoteIds.has(b.id))
    .map(b => ({ ...b, offlinePending: true }));
  return [...pending, ...(remoteBets || [])].sort((a, b) => (Number(b.time) || 0) - (Number(a.time) || 0));
}
