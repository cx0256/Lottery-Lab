import { getVersion } from "@tauri-apps/api/app";
import { NavLink } from "react-router-dom";
import { useEffect, useState } from "react";
import {
  FlaskConical,
  LayoutDashboard,
  Settings,
  Sparkles,
  Trophy,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

type NavItem = {
  to: string;
  label: string;
  desktopLabel: string;
  icon: LucideIcon;
};

const NAV_ITEMS: readonly NavItem[] = [
  { to: "/", label: "快乐8", desktopLabel: "快乐8 · 选十", icon: Sparkles },
  { to: "/football", label: "竞彩AI", desktopLabel: "竞彩足球 & AI", icon: Trophy },
  { to: "/ssq-dlt", label: "双色大乐", desktopLabel: "双色球 & 大乐透", icon: LayoutDashboard },
  { to: "/records", label: "账本回测", desktopLabel: "统一账本 & 回测", icon: FlaskConical },
  { to: "/settings", label: "设置", desktopLabel: "云同步 & 设置", icon: Settings },
];

export function Sidebar(): JSX.Element {
  const [version, setVersion] = useState<string>("");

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
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-border bg-card/90 px-4 py-2.5 backdrop-blur md:hidden">
        <div>
          <h1 className="text-base font-semibold tracking-tight">选号簿 · Lottery Lab</h1>
          <p className="text-[11px] text-muted-foreground">
            快乐8 · 竞彩AI · 双色球 · 大乐透全能台
          </p>
        </div>
        <span className="rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-medium text-secondary-foreground">
          {version ? `v${version}` : "全能版"}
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

      {/* 手机端底部 5 宫格固定标签栏 */}
      <nav
        aria-label="底部导航"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-border bg-card/95 px-1 pb-[env(safe-area-inset-bottom,0px)] pt-1 shadow-[0_-4px_16px_rgba(0,0,0,0.06)] backdrop-blur md:hidden"
      >
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === "/"}
            className={({ isActive }) =>
              cn(
                "flex min-h-[54px] flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1 text-[11px] transition-colors",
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
