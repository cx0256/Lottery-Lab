import { describe, expect, it } from "vitest";

import {
  formatCountdown,
  isWithinDays,
  parseFlexibleDateTime,
} from "@/lib/time";

describe("parseFlexibleDateTime", () => {
  it("解析后端返回的北京时间字符串", () => {
    expect(parseFlexibleDateTime("2026-12-15 21:00:00")).toBe(
      Date.parse("2026-12-15T21:00:00+08:00"),
    );
  });

  it("保留已带时区的 ISO 字符串", () => {
    expect(parseFlexibleDateTime("2026-12-15T13:00:00Z")).toBe(
      Date.parse("2026-12-15T13:00:00Z"),
    );
    expect(parseFlexibleDateTime("2026-12-15T21:00:00+08:00")).toBe(
      Date.parse("2026-12-15T21:00:00+08:00"),
    );
  });

  it("空值或非法字符串返回 null", () => {
    expect(parseFlexibleDateTime(null)).toBeNull();
    expect(parseFlexibleDateTime("")).toBeNull();
    expect(parseFlexibleDateTime("not-a-date")).toBeNull();
  });
});

describe("formatCountdown", () => {
  it("无目标时间时显示占位", () => {
    expect(formatCountdown(null)).toBe("--:--:--");
  });

  it("计算剩余时分秒", () => {
    const now = Date.parse("2026-12-15T20:00:00+08:00");
    const target = Date.parse("2026-12-15T21:02:03+08:00");
    expect(formatCountdown(target, now)).toBe("01:02:03");
  });

  it("已过截止时间归零", () => {
    const now = Date.parse("2026-12-15T22:00:00+08:00");
    const target = Date.parse("2026-12-15T21:00:00+08:00");
    expect(formatCountdown(target, now)).toBe("00:00:00");
  });
});

describe("isWithinDays", () => {
  it("按时间戳判断是否在窗口内", () => {
    const now = Date.parse("2026-12-15T12:00:00+08:00");
    expect(isWithinDays(now - 86_400_000, 7, now)).toBe(true);
    expect(isWithinDays(now - 8 * 86_400_000, 7, now)).toBe(false);
    expect(isWithinDays(0, 7, now)).toBe(true);
  });
});
