import { describe, expect, it } from "vitest";

import {
  jcEstimateBonus,
  jcOptionLabel,
  jcValidateSelection,
  settleFootballPlan,
} from "@/domain/footballSettlement";
import {
  evaluateTicketQuality,
  generateJackpotRows,
  jackpotChanceText,
  winningDrawCount,
} from "@/domain/happy8Jackpot";
import {
  runHappy8Backtest,
  settleHappy8Plan,
} from "@/domain/happy8Prizes";

describe("Happy 8 Pick-10 Combinatorial Coverage & Settlement", () => {
  it("generates 8 disjoint rows covering all 80 balls cleanly", () => {
    const rows = generateJackpotRows(8, [], { smallPrizeWeight: 0, antiPopularity: true });
    expect(rows).toHaveLength(8);
    const union = new Set(rows.flat());
    expect(union.size).toBe(80);
    expect(winningDrawCount(rows) > 0n).toBe(true);
    expect(jackpotChanceText(rows)).toContain("至少一注十中十约为 1 /");
    const quality = evaluateTicketQuality(rows);
    expect(["low", "medium", "high"]).toContain(quality.level);
  });

  it("accumulates up to 20 rows and settles 2026 Happy 8 prize rules accurately", () => {
    const first = generateJackpotRows(10);
    const second = generateJackpotRows(10, first);
    expect(second).toHaveLength(10);

    const drawNumbers = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
    const settled = settleHappy8Plan(
      [
        [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], // 10 hits -> 5,000,000
        [1, 2, 3, 4, 5, 6, 7, 8, 21, 22], // 8 hits -> 720 (2026 rule)
        [21, 22, 23, 24, 25, 26, 27, 28, 29, 30], // 0 hits -> 2
      ],
      { numbers: drawNumbers, top: 5_000_000, awards: {} },
      "2026120",
    );
    expect(settled.state).toBe("won");
    expect(settled.wonCount).toBe(3);
    expect(settled.total).toBe(5_000_722);
  });

  it("runs rolling historical backtest across Happy 8 draws", () => {
    const draws = Array.from({ length: 12 }, (_, idx) => ({
      issue: String(2026001 + idx),
      numbers: Array.from({ length: 20 }, (__, k) => ((idx * 3 + k) % 80) + 1).sort((a, b) => a - b),
    }));
    // Ensure 20 distinct numbers per draw
    const cleanDraws = draws.map((d, i) => ({
      issue: d.issue,
      numbers: Array.from({ length: 20 }, (_, k) => ((i + k * 3) % 80) + 1).sort((a, b) => a - b),
    }));
    const out = runHappy8Backtest({
      draws: cleanDraws,
      startIssue: "2026001",
      endIssue: "2026012",
      ticketsPerIssue: 5,
    });
    expect(out.sampleCount).toBe(12);
    expect(out.rankings).toHaveLength(3);
  });
});

describe("Jingcai Football 5-Market Validation & Settlement", () => {
  it("enforces market pass limits and settles 2x1 parlay accurately", () => {
    const legs = [
      {
        matchId: "1001",
        num: "周六001",
        home: "主队A",
        away: "客队B",
        kickoff: Date.now() + 3600_000,
        market: "had" as const,
        code: "h",
        label: jcOptionLabel("had", "h"),
        sp: 2.1,
        line: 0,
        single: false,
        allUp: true,
      },
      {
        matchId: "1002",
        num: "周六002",
        home: "主队C",
        away: "客队D",
        kickoff: Date.now() + 7200_000,
        market: "hhad" as const,
        code: "d",
        label: jcOptionLabel("hhad", "d"),
        sp: 3.4,
        line: -1,
        single: true,
        allUp: true,
      },
    ];
    expect(jcValidateSelection([legs[0]], 1)).toContain("未开放单关");
    expect(jcValidateSelection(legs, 2)).toBe("");
    expect(jcEstimateBonus(legs, 2)).toBeCloseTo(2 * 2.1 * 3.4 * 2, 2);

    const settled = settleFootballPlan(
      { id: "p1", time: Date.now(), legs, multiple: 2 },
      {
        "1001": { matchId: "1001", home: 2, away: 0, status: "final", manual: false },
        "1002": { matchId: "1002", home: 2, away: 1, status: "final", manual: false },
      },
    );
    expect(settled.state).toBe("won");
    expect(settled.returnAmount).toBeCloseTo(28.56, 2);
  });
});
