import { describe, expect, it } from "vitest";

import { pendingKl8DrawIssues } from "@/lib/kl8AutoSync";
import type { Kl8BetDto, Kl8DrawDto } from "@/lib/ipc";

const DAY = 86_400_000;
const NOW = Date.now();

function bet(issue: string, time = NOW): Kl8BetDto {
  return {
    id: `${issue}-${time}`,
    issue,
    draft: false,
    rows: [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    time,
  };
}

function draw(issue: string, patch: Partial<Kl8DrawDto> = {}): Kl8DrawDto {
  return {
    issue,
    date: "2026-12-15",
    numbers: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
    top: 5_000_000,
    awards: { "0": 2, "5": 3, "6": 5, "7": 80, "8": 800, "9": 8000 },
    awards_confirmed: true,
    manual: false,
    source: "中彩网官方",
    ...patch,
  };
}

describe("pendingKl8DrawIssues", () => {
  it("最近 30 天内缺少开奖的期号需要同步", () => {
    const issues = pendingKl8DrawIssues([bet("2026335")], {});
    expect(issues).toEqual(["2026335"]);
  });

  it("超过 30 天仍无开奖的旧记录不再重试", () => {
    const issues = pendingKl8DrawIssues([bet("2026335", NOW - 31 * DAY)], {});
    expect(issues).toEqual([]);
  });

  it("已确认奖级的开奖不需要同步", () => {
    const issues = pendingKl8DrawIssues([bet("2026335")], {
      "2026335": draw("2026335"),
    });
    expect(issues).toEqual([]);
  });

  it("奖级未确认的开奖在 7 天内继续重试", () => {
    const issues = pendingKl8DrawIssues([bet("2026335")], {
      "2026335": draw("2026335", { awards_confirmed: false }),
    });
    expect(issues).toEqual(["2026335"]);
  });

  it("奖级未确认且超过 7 天的记录停止重试", () => {
    const issues = pendingKl8DrawIssues([bet("2026335", NOW - 8 * DAY)], {
      "2026335": draw("2026335", { awards_confirmed: false }),
    });
    expect(issues).toEqual([]);
  });

  it("手动录入的开奖不自动覆盖或重试", () => {
    const issues = pendingKl8DrawIssues([bet("2026335")], {
      "2026335": draw("2026335", { manual: true, awards_confirmed: false, awards: {} }),
    });
    expect(issues).toEqual([]);
  });

  it("忽略草稿期号与非法期号，并按同期最新记录判断时效", () => {
    const issues = pendingKl8DrawIssues(
      [
        { ...bet("2026335", NOW - 40 * DAY), issue: null },
        bet("12345"),
        bet("2026336", NOW - 40 * DAY),
        bet("2026336", NOW - 1 * DAY),
      ],
      {},
    );
    expect(issues).toEqual(["2026336"]);
  });
});
