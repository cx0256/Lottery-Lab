import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { kl8SyncDraws, type Kl8BetDto, type Kl8DrawDto } from "@/lib/ipc";

const KL8_DRAWS_UPDATED_EVENT = "kl8-draws-updated";
const SYNC_COMPLETED_EVENT = "sync-completed";
const AUTO_SYNC_INTERVAL_MS = 60_000;
const AUTO_SYNC_LIMIT = 15;
const MISSING_DRAW_RETRY_DAYS = 30;
const UNCONFIRMED_AWARDS_RETRY_DAYS = 7;

/**
 * 找出仍需要自动补开奖的期号：
 * - 已保存记录但本地还没有该期开奖；
 * - 开奖号码已有但奖级尚未确认（非手动录入）。
 * 只对最近一段时间的记录重试，避免对历史旧数据无限轮询。
 */
export function pendingKl8DrawIssues(
  bets: readonly Kl8BetDto[],
  draws: Record<string, Kl8DrawDto>,
): string[] {
  const now = Date.now();
  const newestByIssue = new Map<string, number>();
  for (const bet of bets) {
    const issue = bet.issue;
    if (!issue || !/^20\d{5}$/.test(issue)) continue;
    const time = Number(bet.time) || 0;
    newestByIssue.set(issue, Math.max(newestByIssue.get(issue) ?? 0, time));
  }

  const issues: string[] = [];
  for (const [issue, newest] of newestByIssue) {
    const draw = draws[issue];
    if (!draw) {
      if (!newest || now - newest < MISSING_DRAW_RETRY_DAYS * 86_400_000) {
        issues.push(issue);
      }
      continue;
    }
    if (draw.manual || draw.awards_confirmed) continue;
    if (!newest || now - newest < UNCONFIRMED_AWARDS_RETRY_DAYS * 86_400_000) {
      issues.push(issue);
    }
  }
  return issues;
}

/**
 * 账本/选号页自动补开奖：
 * - 进入页面时若存在待开奖期号，立即在后台同步一次（不阻塞本地账本渲染）；
 * - 页面可见期间每 60 秒重试一次，直到开奖与奖级齐全；
 * - 监听后台调度器的同步完成事件，及时刷新界面。
 */
export function useKl8AutoSync(
  bets: readonly Kl8BetDto[],
  draws: Record<string, Kl8DrawDto>,
  options?: { ensureHistory?: boolean },
): boolean {
  const queryClient = useQueryClient();
  const [syncing, setSyncing] = useState(false);
  const busyRef = useRef(false);
  const lastRunRef = useRef(0);

  const needsSync =
    pendingKl8DrawIssues(bets, draws).length > 0 ||
    Boolean(options?.ensureHistory && Object.keys(draws).length === 0);

  useEffect(() => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
      return;
    }
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        Promise.all([
          listen(KL8_DRAWS_UPDATED_EVENT, () => {
            void queryClient.invalidateQueries({ queryKey: ["kl8"] });
          }),
          listen(SYNC_COMPLETED_EVENT, () => {
            void queryClient.invalidateQueries({ queryKey: ["kl8"] });
            void queryClient.invalidateQueries({ queryKey: ["recommendations"] });
            void queryClient.invalidateQueries({ queryKey: ["reviews"] });
          }),
        ]),
      )
      .then((fns) => {
        const stop = () => fns.forEach((fn) => fn());
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [queryClient]);

  useEffect(() => {
    if (!needsSync) return;
    let disposed = false;

    const run = async () => {
      if (busyRef.current) return;
      if (Date.now() - lastRunRef.current < 30_000) return;
      busyRef.current = true;
      lastRunRef.current = Date.now();
      setSyncing(true);
      try {
        await kl8SyncDraws(AUTO_SYNC_LIMIT);
        if (!disposed) {
          await queryClient.invalidateQueries({ queryKey: ["kl8"] });
        }
      } catch {
        // 网络暂不可用时静默等待下一轮重试
      } finally {
        busyRef.current = false;
        if (!disposed) setSyncing(false);
      }
    };

    void run();
    const timer = window.setInterval(() => {
      if (!document.hidden) void run();
    }, AUTO_SYNC_INTERVAL_MS);
    const onVisible = () => {
      if (!document.hidden) void run();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [needsSync, queryClient]);

  return syncing;
}
