export const formatPrize = value => value.toLocaleString('zh-CN', { maximumFractionDigits: 2 }) + ' 元';

export function shareDate(value) {
  return new Date(value).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false
  });
}

export function shareRows(bet) {
  return (bet.rows || []).map(row => [...row].sort((left, right) => left - right));
}

export function shareFileNameFor(bet) {
  return '快乐8投注号码-' + (bet?.issue || '待确认期号') + '-' + (bet?.rows?.length || 0) + '注.png';
}

export function shareText(bet, summary) {
  const rows = shareRows(bet);
  const issue = bet.issue ? '第 ' + bet.issue + ' 期' : '期号待确认';
  return [
    '快乐8 · 选十',
    issue,
    rows.length + ' 注 · 1 倍 · 共 ' + 2 * rows.length + ' 元',
    ...rows.map((row, index) => String(index + 1).padStart(2, '0') + '. ' + row.map(number => String(number).padStart(2, '0')).join(' ')),
    '状态：' + (summary.state === 'won' ? '已中奖' : summary.state === 'lost' ? '未中奖' : summary.state === 'review' ? '待核对' : '待开奖'),
    '仅供核对号码，请前往正规福彩网点购买并核对实际出票。',
    '理性购彩，量力而行；未成年人不得购彩。'
  ].join('\n');
}

function canvasRoundRect(context, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + r, y);
  context.arcTo(x + width, y, x + width, y + height, r);
  context.arcTo(x + width, y + height, x, y + height, r);
  context.arcTo(x, y + height, x, y, r);
  context.arcTo(x, y, x + width, y, r);
  context.closePath();
}

export async function canvasShareCard(bet, summary) {
  const rows = shareRows(bet);
  if (!rows.length) throw Error('没有可分享的投注号码');
  const width = 1080, cardX = 36, cardY = 36, cardWidth = 1008;
  const headerHeight = 232, summaryHeight = 132, rowsHeadHeight = 88, rowHeight = 94, footerHeight = 158;
  const cardHeight = headerHeight + summaryHeight + rowsHeadHeight + rows.length * rowHeight + footerHeight;
  const height = cardY * 2 + cardHeight;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw Error('当前浏览器无法生成分享图片');
  const font = (weight, size) => weight + ' ' + size + 'px "Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif';
  const text = (value, x, y, size, color, weight = '400', align = 'left') => {
    context.fillStyle = color;
    context.font = font(weight, size);
    context.textAlign = align;
    context.textBaseline = 'alphabetic';
    context.fillText(String(value), x, y);
  };
  const issue = bet.issue ? String(bet.issue) : '期号待确认';
  const status = summary.state === 'won' ? '已中奖' : summary.state === 'lost' ? '未中奖' : summary.state === 'review' ? '待核对' : '待开奖';

  context.fillStyle = '#eceefa';
  context.fillRect(0, 0, width, height);
  context.fillStyle = 'rgba(84, 87, 214, .10)';
  context.beginPath(); context.arc(40, 40, 250, 0, Math.PI * 2); context.fill();
  context.fillStyle = 'rgba(242, 96, 60, .08)';
  context.beginPath(); context.arc(1040, height - 20, 220, 0, Math.PI * 2); context.fill();

  context.save();
  context.shadowColor = 'rgba(28, 32, 62, .14)';
  context.shadowBlur = 38;
  context.shadowOffsetY = 12;
  context.fillStyle = '#ffffff';
  canvasRoundRect(context, cardX, cardY, cardWidth, cardHeight, 32);
  context.fill();
  context.restore();

  context.save();
  canvasRoundRect(context, cardX, cardY, cardWidth, cardHeight, 32);
  context.clip();
  const headerGradient = context.createLinearGradient(cardX, cardY, cardX + cardWidth, cardY + headerHeight);
  headerGradient.addColorStop(0, '#5457d6');
  headerGradient.addColorStop(1, '#7a3fe0');
  context.fillStyle = headerGradient;
  context.fillRect(cardX, cardY, cardWidth, headerHeight);
  context.fillStyle = 'rgba(255, 255, 255, .10)';
  context.beginPath(); context.arc(cardX + cardWidth - 40, cardY + 10, 230, 0, Math.PI * 2); context.fill();
  context.strokeStyle = 'rgba(255, 255, 255, .13)';
  context.lineWidth = 2;
  context.beginPath(); context.arc(cardX + cardWidth - 176, cardY + 168, 88, 0, Math.PI * 2); context.stroke();

  context.fillStyle = 'rgba(255, 255, 255, .14)';
  canvasRoundRect(context, cardX + 44, cardY + 42, 88, 88, 22);
  context.fill();
  text('8', cardX + 88, cardY + 103, 52, '#ffffff', '700', 'center');
  text('快乐8 · 选十', cardX + 156, cardY + 91, 36, '#ffffff', '700');
  text('第 ' + issue + ' 期 · 1 倍', cardX + 156, cardY + 135, 24, 'rgba(255,255,255,.76)', '400');

  context.fillStyle = 'rgba(255, 255, 255, .16)';
  canvasRoundRect(context, cardX + cardWidth - 188, cardY + 42, 148, 42, 21);
  context.fill();
  text(status, cardX + cardWidth - 114, cardY + 70, 21, '#ffffff', '700', 'center');
  text(rows.length + ' 注', cardX + cardWidth - 44, cardY + 157, 36, '#ffffff', '700', 'right');
  text('共 ' + 2 * rows.length + ' 元', cardX + cardWidth - 44, cardY + 197, 21, 'rgba(255,255,255,.76)', '400', 'right');

  context.fillStyle = '#fbfbfe';
  context.fillRect(cardX, cardY + headerHeight, cardWidth, summaryHeight);
  context.strokeStyle = '#eceef5';
  context.lineWidth = 1;
  context.beginPath(); context.moveTo(cardX + 44, cardY + headerHeight + summaryHeight); context.lineTo(cardX + cardWidth - 44, cardY + headerHeight + summaryHeight); context.stroke();
  const summaryY = cardY + headerHeight;
  const metrics = [
    ['玩法', '选十单式'], ['注数', rows.length + ' 注'], ['投入', 2 * rows.length + ' 元'], ['状态', status]
  ];
  metrics.forEach(([label, value], index) => {
    const x = [80, 330, 570, 790][index];
    text(label, x, summaryY + 47, 19, '#8a90a0', '400');
    text(value, x, summaryY + 96, index === 3 ? 27 : 31, '#16181f', '700');
  });

  const rowsTop = summaryY + summaryHeight + rowsHeadHeight;
  text('选号内容', 80, rowsTop - 32, 29, '#16181f', '700');
  text('全部 ' + rows.length + ' 注 · 每注 10 个号码', cardX + cardWidth - 80, rowsTop - 32, 20, '#8a90a0', '400', 'right');
  rows.forEach((row, index) => {
    const rowY = rowsTop + index * rowHeight;
    if (index % 2 === 1) {
      context.fillStyle = '#fafaff';
      context.fillRect(cardX, rowY, cardWidth, rowHeight);
    }
    if (index) {
      context.strokeStyle = '#eceef4';
      context.lineWidth = 1;
      context.beginPath(); context.moveTo(cardX + 44, rowY); context.lineTo(cardX + cardWidth - 44, rowY); context.stroke();
    }
    context.fillStyle = '#eeefff';
    canvasRoundRect(context, 80, rowY + 25, 62, 44, 12);
    context.fill();
    text(String(index + 1).padStart(2, '0'), 111, rowY + 55, 21, '#5457d6', '700', 'center');
    row.forEach((number, ballIndex) => {
      const cx = 288 + ballIndex * 72, cy = rowY + 47, radius = 27;
      context.fillStyle = '#f2603c';
      context.beginPath(); context.arc(cx, cy, radius, 0, Math.PI * 2); context.fill();
      context.strokeStyle = 'rgba(255, 255, 255, .22)';
      context.lineWidth = 1.5;
      context.beginPath(); context.arc(cx, cy, radius - 4, 0, Math.PI * 2); context.stroke();
      text(String(number).padStart(2, '0'), cx, cy + 8, 22, '#ffffff', '700', 'center');
    });
  });

  const footerTop = rowsTop + rows.length * rowHeight;
  context.strokeStyle = '#dfe1e9';
  context.lineWidth = 1.5;
  context.setLineDash([12, 8]);
  context.beginPath(); context.moveTo(cardX + 44, footerTop + 24); context.lineTo(cardX + cardWidth - 44, footerTop + 24); context.stroke();
  context.setLineDash([]);
  text('方案编号 ' + (bet.id ? bet.id.slice(0, 16) : '本机') + ' · ' + shareDate(bet.time), 80, footerTop + 62, 17, '#969cad');
  text('仅供核对号码，请以彩票终端实际出票为准', 80, footerTop + 98, 20, '#333844', '700');
  text('请前往正规福彩网点购买 · 理性购彩，量力而行 · 未成年人不得购彩', 80, footerTop + 130, 18, '#8a90a0');
  text('快乐8选号簿', cardX + cardWidth - 80, footerTop + 130, 18, '#5457d6', '700', 'right');
  context.restore();
  const dataUrl = canvas.toDataURL('image/png');
  return await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve({ blob, dataUrl }) : reject(Error('图片生成失败')), 'image/png'));
}

export async function copyTextContent(content) {
  if (typeof window !== 'undefined' && window.PocketBridge && typeof window.PocketBridge.copyText === 'function' && window.PocketBridge.copyText(content)) {
    return;
  }
  try {
    await navigator.clipboard.writeText(content);
  } catch {
    const area = document.createElement('textarea');
    area.value = content;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.append(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    if (!copied) throw Error('复制受限');
  }
}
