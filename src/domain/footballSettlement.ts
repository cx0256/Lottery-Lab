/**
 * Jingcai Football (竞彩足球) 5-Market Odds, Validation & Settlement Engine.
 */

import type { JcPlanDto, JcPlanLeg, JcResultDto } from "@/lib/ipc";

export type JcMarketKey = "had" | "hhad" | "crs" | "ttg" | "hafu";

export const JC_MARKET_NAMES: Record<JcMarketKey, string> = {
  had: "胜平负",
  hhad: "让球胜平负",
  crs: "比分",
  ttg: "总进球",
  hafu: "半全场",
};

export const JC_SCORE_CODES = [
  "s01s00", "s02s00", "s02s01", "s03s00", "s03s01", "s03s02",
  "s04s00", "s04s01", "s04s02", "s05s00", "s05s01", "s05s02", "s1sh",
  "s00s00", "s01s01", "s02s02", "s03s03", "s1sd",
  "s00s01", "s00s02", "s01s02", "s00s03", "s01s03", "s02s03",
  "s00s04", "s01s04", "s02s04", "s00s05", "s01s05", "s02s05", "s1sa",
] as const;

export const JC_MARKET_CODES: Record<JcMarketKey, readonly string[]> = {
  had: ["h", "d", "a"],
  hhad: ["h", "d", "a"],
  crs: JC_SCORE_CODES,
  ttg: ["s0", "s1", "s2", "s3", "s4", "s5", "s6", "s7"],
  hafu: ["hh", "hd", "ha", "dh", "dd", "da", "ah", "ad", "aa"],
};

export function jcOptionLabel(market: JcMarketKey, code: string): string {
  if (market === "had" || market === "hhad") {
    return ({ h: "胜", d: "平", a: "负" } as Record<string, string>)[code] ?? code;
  }
  if (market === "ttg") return code === "s7" ? "7+" : code.slice(1) + "球";
  if (market === "hafu") {
    return code
      .split("")
      .map((x) => ({ h: "胜", d: "平", a: "负" } as Record<string, string>)[x] ?? x)
      .join("");
  }
  if (code === "s1sh") return "胜其它";
  if (code === "s1sd") return "平其它";
  if (code === "s1sa") return "负其它";
  const m = /s(\d\d)s(\d\d)/.exec(code);
  return m ? `${Number(m[1])}-${Number(m[2])}` : code;
}

export function jcSingleBetCap(legCount: number): number {
  if (legCount === 1) return 100_000;
  if (legCount <= 3) return 200_000;
  if (legCount <= 5) return 500_000;
  return 1_000_000;
}

export function jcEstimateBonus(legs: readonly JcPlanLeg[], multiple: number): number {
  if (!legs.length || multiple < 1) return 0;
  const product = legs.reduce((acc, l) => acc * l.sp, 1);
  const singleBet = Math.min(2 * product, jcSingleBetCap(legs.length));
  return (Math.floor(singleBet * 100) / 100) * multiple;
}

export function jcValidateSelection(legs: readonly JcPlanLeg[], multiple: number): string {
  if (!Number.isSafeInteger(multiple) || multiple < 1 || multiple > 100_000) {
    return "请填写有效的正整数倍数";
  }
  if (!legs.length) return "请选择比赛";
  const limit = legs.some((l) => l.market === "crs" || l.market === "hafu")
    ? 4
    : legs.some((l) => l.market === "ttg")
      ? 6
      : 8;
  if (legs.length > limit) return `当前玩法组合最多可串 ${limit} 场`;
  if (legs.length === 1 && legs[0].single === false) {
    return "该选项未开放单关，请至少选择两场比赛";
  }
  if (legs.length > 1 && legs.some((l) => l.allUp === false)) {
    return "所选场次中存在未开放过关的玩法";
  }
  return "";
}

function outcomeCode(diff: number): "h" | "d" | "a" {
  return diff > 0 ? "h" : diff < 0 ? "a" : "d";
}

function actualMarketCode(
  leg: JcPlanLeg,
  res: JcResultDto,
): { code: string | null; label: string } {
  const { home, away, halfHome, halfAway } = res;
  if (leg.market === "had") {
    const c = outcomeCode(home - away);
    return { code: c, label: `${home}:${away}（${jcOptionLabel("had", c)}）` };
  }
  if (leg.market === "hhad") {
    const c = outcomeCode(home + Number(leg.line || 0) - away);
    return { code: c, label: `${home}:${away}（让球${jcOptionLabel("hhad", c)}）` };
  }
  if (leg.market === "ttg") {
    const sum = home + away;
    const c = sum >= 7 ? "s7" : `s${sum}`;
    return { code: c, label: `${home}:${away}（总${sum}球）` };
  }
  if (leg.market === "crs") {
    let c: string;
    if (home > away && (home > 5 || away > 2)) c = "s1sh";
    else if (home === away && home > 3) c = "s1sd";
    else if (home < away && (away > 5 || home > 2)) c = "s1sa";
    else c = `s${String(home).padStart(2, "0")}s${String(away).padStart(2, "0")}`;
    return { code: c, label: `${home}:${away}` };
  }
  if (halfHome == null || halfAway == null) {
    return { code: null, label: `${home}:${away}（缺半场比分）` };
  }
  const c = `${outcomeCode(halfHome - halfAway)}${outcomeCode(home - away)}`;
  return {
    code: c,
    label: `半${halfHome}:${halfAway} 全${home}:${away}（${jcOptionLabel("hafu", c)}）`,
  };
}

export interface JcLegReview {
  matchId: string;
  state: "correct" | "incorrect" | "pending" | "review";
  actualLabel: string;
  result: JcResultDto | null;
}

export interface JcPlanSettlement {
  state: "pending" | "won" | "lost" | "review";
  label: string;
  cost: number;
  estimatedReturn: number;
  returnAmount: number | null;
  reviews: JcLegReview[];
}

export function settleFootballPlan(
  plan: JcPlanDto,
  resultsMap: Record<string, JcResultDto>,
): JcPlanSettlement {
  const activeLegs = plan.ticket?.legs?.length ? plan.ticket.legs : plan.legs;
  const mult = plan.ticket?.multiple ?? plan.multiple ?? 1;
  const cost = 2 * mult;
  const estimatedReturn = jcEstimateBonus(activeLegs, mult);

  const reviews: JcLegReview[] = activeLegs.map((leg) => {
    const mid = String(leg.matchId);
    const res = resultsMap[mid] ?? null;
    if (!res) {
      return { matchId: mid, state: "pending", actualLabel: "待开奖", result: null };
    }
    const { code, label } = actualMarketCode(leg, res);
    if (!code) {
      return { matchId: mid, state: "review", actualLabel: label, result: res };
    }
    return {
      matchId: mid,
      state: code === leg.code ? "correct" : "incorrect",
      actualLabel: label,
      result: res,
    };
  });

  const anyIncorrect = reviews.some((r) => r.state === "incorrect");
  const allCorrect = reviews.length > 0 && reviews.every((r) => r.state === "correct");
  const anyReview = reviews.some((r) => r.state === "review");

  if (anyIncorrect) {
    return {
      state: "lost",
      label: "未猜中",
      cost,
      estimatedReturn,
      returnAmount: 0,
      reviews,
    };
  }
  if (allCorrect) {
    return {
      state: "won",
      label: `中 ${estimatedReturn.toFixed(2)} 元`,
      cost,
      estimatedReturn,
      returnAmount: estimatedReturn,
      reviews,
    };
  }
  return {
    state: anyReview ? "review" : "pending",
    label: anyReview ? "待补半场" : "待开奖",
    cost,
    estimatedReturn,
    returnAmount: null,
    reviews,
  };
}

export function formatFootballTicketText(
  plan: JcPlanDto,
  settlement: JcPlanSettlement,
): string {
  const legs = plan.ticket?.legs?.length ? plan.ticket.legs : plan.legs;
  const mult = plan.ticket?.multiple ?? plan.multiple ?? 1;
  const passText = legs.length === 1 ? "单关" : `${legs.length}串1`;
  return [
    "竞彩足球出票参考单（请核对后出票）",
    `${passText} · 1注 · ${mult}倍 · 投入 ${2 * mult} 元`,
    ...legs.map(
      (l, i) =>
        `${i + 1}. ${l.num} ${l.home} VS ${l.away}\n   ${JC_MARKET_NAMES[l.market]}${l.market === "hhad" ? `(${l.line >= 0 ? "+" : ""}${l.line})` : ""} · ${l.label} · SP ${l.sp.toFixed(2)}`,
    ),
    `全部命中理论税前返奖：${settlement.estimatedReturn.toFixed(2)} 元`,
    `状态：${settlement.label}`,
  ].join("\n");
}
