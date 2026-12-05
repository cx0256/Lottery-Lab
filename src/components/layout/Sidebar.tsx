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
  desktopLabel: string;
  icon: LucideIcon;
};

const NAV_ITEMS: readonly NavItem[] = [
  {
    to: "/",
    label: "选号",
    mobileTitle: "数字选号",
    desktopLabel: "数字选号 · 快乐8/双色/大乐",
    icon: Sparkles,
  },
  {
    to: "/football",
    label: "足彩",
    mobileTitle: "足球竞彩",
    desktopLabel: "足球竞彩 & AI",
    icon: Trophy,
  },
  {
    to: "/records",
    label: "账本",
    mobileTitle: "统一账本",
    desktopLabel: "统一账本 & 回测",
    icon: Wallet,
  },
  {
    to: "/settings",
    label: "设置",
    mobileTitle: "系统设置",
    desktopLabel: "云同步 & 设置",
    icon: Settings,
  },
];

function resolveMobileTitle(pathname: string): string {
  const matched = NAV_ITEMS.find((item) =>
    item.to === "/" ? pathname === "/" : pathname.startsWith(item.to),
  );
  return matched?.mobileTitle ?? "数字选号";
}

export function Sidebar(): JSX.Element {
  const [version, setVersion] = useState<string>("");
  const { pathname } = useLocation();
  const mobileTitle = resolveMobileTitle(pathname);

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
      {/* 手机端精简吸顶标题栏 */}
      <header className="sticky top-0 z-30 flex h-12 items-center justify-between border-b border-border bg-card/95 px-4 backdrop-blur md:hidden">
        <div className="flex items-center gap-2">
          <h1 className="text-base font-bold tracking-tight">{mobileTitle}</h1>
          <span className="text-[11px] font-medium text-muted-foreground">
            Lottery Lab
          </span>
        </div>
        <span className="rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-medium text-secondary-foreground">
          {version ? `v${version}` : "手机版"}
        </span>
      </header>

      {/* 桌面端侧边导航栏 */}
      <aside className="hidden shrink-0 flex-col border-r border-border bg-card/40 md:sticky md:top-0 md:flex md:h-[100dvh] md:w-56">
        <div className="px-5 py-6">
          <h1 className="text-lg font-semibold tracking-tight">Lottery Lab</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            快乐8 · 竞彩AI · 双色球 · 大乐透
          </p>
        </div>
        <nav aria-label="主导航" className="flex flex-1 flex-col gap-1 px-2 pb-4">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/"}
              className={({ isActive }) =>
                cn(
                  "flex shrink-0 items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors",
                  "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                  isActive && "bg-accent font-medium text-accent-foreground",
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
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-border bg-card/95 px-2 pb-[env(safe-area-inset-bottom,0px)] pt-1 shadow-[0_-4px_16px_rgba(0,0,0,0.06)] backdrop-blur md:hidden"
      >
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === "/"}
            className={({ isActive }) =>
              cn(
                "flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1 text-[11px] transition-colors",
                isActive
                  ? "bg-primary/12 font-semibold text-primary"
                  : "text-muted-foreground active:bg-secondary",
              )
            }
          >
            <item.icon className="h-4 w-4 shrink-0" aria-hidden />
            <span className="truncate">{item.label}</span>
          </NavLink>
        ))}
      </nav>
    </>
  );
}
