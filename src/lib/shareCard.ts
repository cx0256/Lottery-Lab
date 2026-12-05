/**
 * Unified 1080p Canvas share card builders & Android/Web WeChat share bridge.
 */

import {
  formatFootballTicketText,
  JC_MARKET_NAMES,
  settleFootballPlan,
} from "@/domain/footballSettlement";
import {
  formatHappy8ShareText,
  renderHappy8SharePng,
  settleHappy8Plan,
} from "@/domain/happy8Prizes";
import type {
  JcPlanDto,
  Kl8BetDto,
  RecommendationDto,
  ReviewDto,
} from "@/lib/ipc";
import { toneLabel } from "@/lib/labels";

interface PocketBridgeApi {
  shareImage?: (dataUrl: string, fileName: string, text: string) => boolean;
  saveImage?: (dataUrl: string, fileName: string) => boolean;
  copyText?: (content: string) => boolean;
}

declare global {
  interface Window {
    PocketBridge?: PocketBridgeApi;
  }
}

export interface ShareCardPayload {
  title: string;
  fileName: string;
  dataUrl: string;
  blob: Blob;
  text: string;
}

function canvasRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function toNumberList(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
}

async function canvasToPayload(
  canvas: HTMLCanvasElement,
  title: string,
  fileName: string,
  text: string,
): Promise<ShareCardPayload> {
  const dataUrl = canvas.toDataURL("image/png");
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("生成分享图片失败"))),
      "image/png",
    ),
  );
  return { title, fileName, dataUrl, blob, text };
}

export async function buildHappy8SharePayload(
  bet: Kl8BetDto,
  settlement: ReturnType<typeof settleHappy8Plan>,
): Promise<ShareCardPayload> {
  const png = await renderHappy8SharePng(bet, settlement);
  return {
    title: `快乐8 · ${bet.issue ? `第 ${bet.issue} 期` : "草稿方案"}`,
    fileName: png.fileName,
    dataUrl: png.dataUrl,
    blob: png.blob,
    text: formatHappy8ShareText(bet, settlement),
  };
}

export async function buildFootballSharePayload(
  plan: JcPlanDto,
  settlement: ReturnType<typeof settleFootballPlan>,
): Promise<ShareCardPayload> {
  const activeLegs = plan.ticket?.legs?.length ? plan.ticket.legs : plan.legs;
  const multiple = plan.ticket?.multiple ?? plan.multiple ?? 1;
  const width = 1080;
  const cardX = 36;
  const cardY = 36;
  const cardW = 1008;
  const headerH = 224;
  const summaryH = 128;
  const rowH = 112;
  const footerH = 148;
  const cardH = headerH + summaryH + 64 + Math.max(1, activeLegs.length) * rowH + footerH;
  const height = cardY * 2 + cardH;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("当前环境不支持画布生成");

  const write = (
    val: string,
    x: number,
    y: number,
    size: number,
    color: string,
    weight = "400",
    align: CanvasTextAlign = "left",
  ) => {
    ctx.fillStyle = color;
    ctx.font = `${weight} ${size}px "PingFang SC","Microsoft YaHei",sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = "alphabetic";
    ctx.fillText(val, x, y);
  };

  ctx.fillStyle = "#eceefa";
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  canvasRoundRect(ctx, cardX, cardY, cardW, cardH, 32);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.clip();

  const grad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + headerH);
  grad.addColorStop(0, "#1e3a5f");
  grad.addColorStop(1, "#3b5bdb");
  ctx.fillStyle = grad;
  ctx.fillRect(cardX, cardY, cardW, headerH);

  const passType = activeLegs.length === 1 ? "单关" : `${activeLegs.length}串1`;
  write("竞彩足球 · 出票参考单", cardX + 48, cardY + 88, 38, "#ffffff", "700");
  write(
    `${passType} · ${multiple} 倍 · ${plan.ticket ? "已确认票面" : "参考方案"}`,
    cardX + 48,
    cardY + 136,
    24,
    "rgba(255,255,255,0.84)",
  );
  write(`${settlement.cost} 元`, cardX + cardW - 48, cardY + 96, 38, "#ffffff", "700", "right");
  write(settlement.label, cardX + cardW - 48, cardY + 140, 22, "#fde68a", "700", "right");

  const summaryY = cardY + headerH;
  ctx.fillStyle = "#f8fafc";
  ctx.fillRect(cardX, summaryY, cardW, summaryH);
  const metrics = [
    ["过关", passType],
    ["倍数", `${multiple} 倍`],
    ["投入", `${settlement.cost} 元`],
    ["预计最高", `${(plan.estimate || 0).toFixed(2)} 元`],
  ];
  metrics.forEach(([k, v], i) => {
    const x = [84, 310, 520, 740][i];
    write(k, x, summaryY + 46, 19, "#64748b");
    write(v, x, summaryY + 92, 26, "#0f172a", "700");
  });

  const rowsTop = summaryY + summaryH + 64;
  write("比赛明细", 84, rowsTop - 22, 26, "#0f172a", "700");
  activeLegs.forEach((leg, idx) => {
    const ry = rowsTop + idx * rowH;
    if (idx % 2 === 1) {
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(cardX, ry, cardW, rowH);
    }
    write(
      `${leg.num} · ${leg.home} VS ${leg.away}`,
      84,
      ry + 44,
      24,
      "#0f172a",
      "700",
    );
    write(
      `${JC_MARKET_NAMES[leg.market]} · ${leg.label} (SP ${leg.sp.toFixed(2)})`,
      84,
      ry + 84,
      21,
      "#3b5bdb",
      "600",
    );
  });

  const footY = rowsTop + Math.max(1, activeLegs.length) * rowH;
  write(
    "仅供核对赛事选项，请前往正规体彩网点购彩并核对票面",
    84,
    footY + 76,
    20,
    "#64748b",
  );
  write("Lottery Lab · 竞彩选单", cardX + cardW - 84, footY + 76, 20, "#3b5bdb", "700", "right");
  ctx.restore();

  const fileName = `竞彩足球-${passType}-${plan.id.slice(0, 8)}.png`;
  return canvasToPayload(
    canvas,
    `竞彩足球 · ${passType}`,
    fileName,
    formatFootballTicketText(plan, settlement),
  );
}

export async function buildRecommendationSharePayload(
  rec: RecommendationDto,
  review: ReviewDto | null,
): Promise<ShareCardPayload> {
  const isSsq = rec.lottery_type === "ssq";
  const lotteryName = isSsq ? "福彩双色球" : "体彩大乐透";
  const ticket = rec.recommended_numbers;
  const reds = toNumberList(
    ticket.reds ?? ticket.redBank ?? ticket.front ?? ticket.frontBank ?? ticket.redDan ?? ticket.frontDan,
  );
  const redTuo = toNumberList(ticket.redTuo ?? ticket.frontTuo);
  const blues = toNumberList(
    ticket.blues ?? ticket.blueBank ?? ticket.back ?? ticket.backBank ?? ticket.backDan,
  );
  const backTuo = toNumberList(ticket.backTuo);
  const allReds = [...reds, ...redTuo];
  const allBlues = [...blues, ...backTuo];

  const pName = isSsq ? "红" : "前";
  const sName = isSsq ? "蓝" : "后";
  const statusText = review
    ? `命中 ${pName}${review.primary_hits} ${sName}${review.secondary_hits}`
    : "待开奖复盘";

  const width = 1080;
  const cardX = 36;
  const cardY = 36;
  const cardW = 1008;
  const headerH = 224;
  const summaryH = 128;
  const ballsH = 220;
  const footerH = 148;
  const cardH = headerH + summaryH + ballsH + footerH;
  const height = cardY * 2 + cardH;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("当前环境不支持画布生成");

  const write = (
    val: string,
    x: number,
    y: number,
    size: number,
    color: string,
    weight = "400",
    align: CanvasTextAlign = "left",
  ) => {
    ctx.fillStyle = color;
    ctx.font = `${weight} ${size}px "PingFang SC","Microsoft YaHei",sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = "alphabetic";
    ctx.fillText(val, x, y);
  };

  ctx.fillStyle = "#eceefa";
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  canvasRoundRect(ctx, cardX, cardY, cardW, cardH, 32);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.clip();

  const grad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + headerH);
  grad.addColorStop(0, isSsq ? "#9f1239" : "#1d4ed8");
  grad.addColorStop(1, isSsq ? "#e11d48" : "#4f46e5");
  ctx.fillStyle = grad;
  ctx.fillRect(cardX, cardY, cardW, headerH);

  write(`${lotteryName} · 选号核对单`, cardX + 48, cardY + 88, 38, "#ffffff", "700");
  write(
    `第 ${rec.target_issue} 期 · ${toneLabel(String(rec.parsed_request.tone ?? ""))}`,
    cardX + 48,
    cardY + 136,
    24,
    "rgba(255,255,255,0.86)",
  );
  write(`${rec.stake_amount} 元`, cardX + cardW - 48, cardY + 96, 38, "#ffffff", "700", "right");
  write(statusText, cardX + cardW - 48, cardY + 140, 22, "#fde68a", "700", "right");

  const summaryY = cardY + headerH;
  ctx.fillStyle = "#f9fafc";
  ctx.fillRect(cardX, summaryY, cardW, summaryH);
  const metrics = [
    ["彩种", isSsq ? "双色球" : "大乐透"],
    ["期号", rec.target_issue],
    ["投入", `${rec.stake_amount} 元`],
    ["状态", statusText],
  ];
  metrics.forEach(([k, v], i) => {
    const x = [84, 310, 560, 770][i];
    write(k, x, summaryY + 46, 19, "#64748b");
    write(v, x, summaryY + 92, 26, "#0f172a", "700");
  });

  const ballsTop = summaryY + summaryH;
  write("推荐号码", 84, ballsTop + 58, 26, "#0f172a", "700");

  const startX = 114;
  const cy = ballsTop + 140;
  let cursor = 0;
  allReds.forEach((num) => {
    const cx = startX + cursor * 82;
    ctx.fillStyle = "#e11d48";
    ctx.beginPath();
    ctx.arc(cx, cy, 30, 0, Math.PI * 2);
    ctx.fill();
    write(String(num).padStart(2, "0"), cx, cy + 9, 24, "#ffffff", "700", "center");
    cursor += 1;
  });
  if (allReds.length > 0 && allBlues.length > 0) {
    write("+", startX + cursor * 82 - 12, cy + 9, 26, "#64748b", "700", "center");
    cursor += 0.6;
  }
  allBlues.forEach((num) => {
    const cx = startX + cursor * 82;
    ctx.fillStyle = "#2563eb";
    ctx.beginPath();
    ctx.arc(cx, cy, 30, 0, Math.PI * 2);
    ctx.fill();
    write(String(num).padStart(2, "0"), cx, cy + 9, 24, "#ffffff", "700", "center");
    cursor += 1;
  });

  const footY = ballsTop + ballsH;
  write("仅供核对号码，最终以正规网点出票为准 · 理性购彩", 84, footY + 76, 20, "#64748b");
  write("Lottery Lab · 选号簿", cardX + cardW - 84, footY + 76, 20, "#314c78", "700", "right");
  ctx.restore();

  const shareTextContent = [
    `${lotteryName} · 第 ${rec.target_issue} 期`,
    rec.ticket_text,
    `金额：${rec.stake_amount} 元 · 状态：${statusText}`,
    "仅供核对号码，请前往正规网点购买并核对实际出票。",
  ].join("\n");

  return canvasToPayload(
    canvas,
    `${lotteryName} · 第 ${rec.target_issue} 期`,
    `${isSsq ? "双色球" : "大乐透"}-${rec.target_issue}.png`,
    shareTextContent,
  );
}

export type ShareEnvironment = "android" | "web-share" | "desktop-web";

export function getShareEnvironment(): ShareEnvironment {
  if (typeof window !== "undefined" && typeof window.PocketBridge?.shareImage === "function") {
    return "android";
  }
  if (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function"
  ) {
    return "web-share";
  }
  return "desktop-web";
}

export async function copyShareText(content: string): Promise<void> {
  if (window.PocketBridge?.copyText?.(content)) {
    return;
  }
  try {
    await navigator.clipboard.writeText(content);
  } catch {
    const area = document.createElement("textarea");
    area.value = content;
    area.setAttribute("readonly", "");
    area.style.cssText = "position:fixed;left:-9999px;top:0";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    if (!ok) throw new Error("复制受限，请保存图片发送");
  }
}

export function saveShareImage(payload: ShareCardPayload): string {
  if (window.PocketBridge?.saveImage?.(payload.dataUrl, payload.fileName)) {
    return "已保存到手机相册（Pictures/LotteryLab），可直接发微信";
  }
  const objectUrl = URL.createObjectURL(payload.blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = payload.fileName;
  link.style.display = "none";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  return "已开始保存高清长图，可在微信中发送该图片";
}

export async function shareToWeChatOrSystem(
  payload: ShareCardPayload,
): Promise<string> {
  if (window.PocketBridge?.shareImage?.(payload.dataUrl, payload.fileName, payload.text)) {
    return "已调起手机系统分享面板，请选择「微信」发送";
  }

  try {
    const file = new File([payload.blob], payload.fileName, { type: "image/png" });
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.share === "function" &&
      navigator.canShare?.({ files: [file] })
    ) {
      await navigator.share({
        files: [file],
        title: payload.title,
        text: payload.text,
      });
      return "已打开系统分享面板";
    }
  } catch (err) {
    if ((err as Error)?.name === "AbortError") {
      return "已取消系统分享";
    }
  }

  try {
    if (
      typeof navigator !== "undefined" &&
      navigator.clipboard &&
      typeof ClipboardItem !== "undefined"
    ) {
      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": payload.blob }),
      ]);
      return "已复制选号图片到剪贴板！切换到电脑微信对话框按 Ctrl+V 即可直接发送（手机安装 APK 后可一键直唤微信）";
    }
  } catch {
    // Fall through to text + download fallback.
  }

  let copiedText = false;
  try {
    await copyShareText(payload.text);
    copiedText = true;
  } catch {
    copiedText = false;
  }
  saveShareImage(payload);
  return copiedText
    ? "浏览器限制图片剪贴板，已为您下载选号长图并复制号码文字，可直接拖入或粘贴到微信发送"
    : "已为您下载高清选号长图，请打开微信直接发送该图片（或点下方「复制文字」）";
}
