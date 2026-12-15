/**
 * 时间解析与倒计时展示工具。
 * 兼容后端返回的 "YYYY-MM-DD HH:mm:ss"（默认北京时间）以及带时区的 ISO 字符串。
 */

const BEIJING_OFFSET = "+08:00";
const DAY_MS = 86_400_000;

/** 解析销售截止时间等日期字符串，失败返回 null。 */
export function parseFlexibleDateTime(raw?: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const hasTimezone = /(?:z|[+-]\d{2}:?\d{2})$/i.test(trimmed);
  const normalized = hasTimezone
    ? trimmed
    : `${trimmed.replace(" ", "T")}${BEIJING_OFFSET}`;

  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? ms : null;
}

/** 根据截止时间戳生成 HH:mm:ss 倒计时，已截止返回 00:00:00。 */
export function formatCountdown(targetMs: number | null, now = Date.now()): string {
  if (targetMs === null) return "--:--:--";
  const diff = Math.max(0, Math.floor((targetMs - now) / 1000));
  const h = Math.floor(diff / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  return [h, m, s].map((v) => String(v).padStart(2, "0")).join(":");
}

export function isWithinDays(timestamp: number, days: number, now = Date.now()): boolean {
  if (!timestamp) return true;
  return now - timestamp < days * DAY_MS;
}
