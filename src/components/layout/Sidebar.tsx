import { getVersion } from "@tauri-apps/api/app";
import { NavLink, useLocation } from "react-router-dom";
import { useEffect, useState } from "react";
import {
  Settings,
  Sparkles,
  Trophy,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

type NavItem = {
  to: string;
  label: string;
  mobileTitle: string;
  mobileSubtitle: string;
  desktopLabel: string;
  icon: LucideIcon;
};

const NAV_ITEMS: readonly NavItem[] = [
  {
    to: "/",
    label: "选号",
    mobileTitle: "数字选号",
    mobileSubtitle: "开奖大厅 · 智能选号",
    desktopLabel: "数字选号 · 快乐8/双色/大乐",
    icon: Sparkles,
  },
  {
    to: "/football",
    label: "足彩",
    mobileTitle: "足球竞彩",
    mobileSubtitle: "在售赛单 · AI 串关",
    desktopLabel: "足球竞彩 & AI",
    icon: Trophy,
  },
  {
    to: "/records",
    label: "账本",
    mobileTitle: "我的账本",
    mobileSubtitle: "收支统计 · 中奖记录",
    desktopLabel: "统一账本 & 回测",
    icon: Wallet,
  },
  {
    to: "/settings",
    label: "设置",
    mobileTitle: "系统设置",
    mobileSubtitle: "云同步 · AI 模型",
    desktopLabel: "云同步 & 设置",
    icon: Settings,
  },
];

function resolveMobileMeta(pathname: string): { title: string; subtitle: string } {
  const matched = NAV_ITEMS.find((item) =>
    item.to === "/" ? pathname === "/" : pathname.startsWith(item.to),
  );
  return {
    title: matched?.mobileTitle ?? "数字选号",
    subtitle: matched?.mobileSubtitle ?? "开奖大厅 · 智能选号",
  };
}

export function Sidebar(): JSX.Element {
  const [version, setVersion] = useState<string>("");
  const { pathname } = useLocation();
  const { title, subtitle } = resolveMobileMeta(pathname);

  useEffect(() => {
    let active = true;
    getVersion()
      .then((value) => {
        if (active) setVersion(value);
      })
      .catch(() => {
        if (active) setVersion("");
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <>
      {/* 手机端吸顶标题栏 */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-border/80 bg-card/95 px-4 backdrop-blur md:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-gradient-to-br from-brand to-brand-strong text-white shadow-brand">
            <Sparkles className="h-4 w-4" aria-hidden />
          </span>
          <div className="min-w-0 leading-tight">
            <h1 className="truncate text-[17px] font-extrabold tracking-tight">{title}</h1>
            <p className="truncate text-[10.5px] font-medium text-muted-foreground">
              {subtitle}
            </p>
          </div>
        </div>
        <span className="shrink-0 rounded-full bg-brand-soft px-2.5 py-1 text-[11px] font-bold text-brand">
          {version ? `v${version}` : "手机版"}
        </span>
      </header>

      {/* 桌面端侧边导航栏 */}
      <aside className="hidden shrink-0 flex-col border-r border-border bg-card md:sticky md:top-0 md:flex md:h-[100dvh] md:w-56">
        <div className="flex items-center gap-2.5 px-5 py-5">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-brand to-brand-strong text-white shadow-brand">
            <Sparkles className="h-4 w-4" aria-hidden />
          </span>
          <div>
            <h1 className="text-base font-bold leading-tight tracking-tight">Lottery Lab</h1>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              快乐8 · 竞彩 · 双色球 · 大乐透
            </p>
          </div>
        </div>
        <nav aria-label="主导航" className="flex flex-1 flex-col gap-1 px-3 pb-4">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/"}
              className={({ isActive }) =>
                cn(
                  "flex shrink-0 items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition-colors",
                  "text-muted-foreground hover:bg-brand-soft hover:text-brand",
                  isActive && "bg-brand-soft font-semibold text-brand",
                )
              }
            >
              <item.icon className="h-4 w-4" aria-hidden />
              <span>{item.desktopLabel}</span>
            </NavLink>
          ))}
        </nav>
        <div className="px-5 py-4 text-[11px] text-muted-foreground">
          {version ? `版本 ${version} · 本地+云同步` : "本地+云同步版"}
        </div>
      </aside>

      {/* 手机端底部 4 宫格固定标签栏 */}
      <nav
        aria-label="底部导航"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-border/80 bg-card/95 pb-[env(safe-area-inset-bottom,0px)] shadow-[0_-6px_20px_-12px_rgba(15,23,42,0.25)] backdrop-blur md:hidden"
      >
        <div className="grid grid-cols-4 px-2 pt-1.5">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/"}
              className={({ isActive }) =>
                cn(
                  "flex min-h-[54px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 pb-1.5 text-[11px] transition-colors",
                  isActive
                    ? "font-bold text-brand"
                    : "text-muted-foreground active:bg-secondary",
                )
              }
            >
              {({ isActive }) => (
                <>
                  <span
                    className={cn(
                      "grid h-7 w-12 place-items-center rounded-full transition-colors",
                      isActive && "bg-brand-soft",
                    )}
                  >
                    <item.icon
                      className="h-[18px] w-[18px]"
                      strokeWidth={isActive ? 2.4 : 2}
                      aria-hidden
                    />
                  </span>
                  <span className="truncate">{item.label}</span>
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </>
  );
}
