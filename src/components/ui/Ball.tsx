import { cn } from "@/lib/utils";

export type BallTone = "red" | "blue" | "green" | "brand" | "gold" | "ghost" | "muted";

const TONE_CLASS: Record<BallTone, string> = {
  red: "bg-gradient-to-b from-rose-500 to-red-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_2px_4px_-1px_rgba(220,38,38,0.45)]",
  blue:
    "bg-gradient-to-b from-sky-500 to-blue-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_2px_4px_-1px_rgba(37,99,235,0.45)]",
  green:
    "bg-gradient-to-b from-emerald-500 to-emerald-600 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_2px_4px_-1px_rgba(5,150,105,0.45)]",
  brand:
    "bg-gradient-to-b from-brand to-brand-strong text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_2px_4px_-1px_rgba(84,87,214,0.45)]",
  gold:
    "bg-gradient-to-b from-amber-300 to-amber-500 text-amber-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_2px_4px_-1px_rgba(217,119,6,0.4)]",
  ghost: "border border-white/25 bg-white/15 text-white",
  muted: "border border-border bg-card text-foreground",
};

const SIZE_CLASS = {
  xs: "h-6 w-6 text-[10px]",
  sm: "h-7 w-7 text-[11px]",
  md: "h-8 w-8 text-xs",
  lg: "h-9 w-9 text-sm",
  xl: "h-11 w-11 text-base",
} as const;

export type BallSize = keyof typeof SIZE_CLASS;

/**
 * 彩票号码球：统一红/蓝/绿/品牌色渐变球样式，尺寸可通过 size 或 className 覆盖。
 */
export function LotteryBall({
  value,
  tone = "red",
  size = "sm",
  className,
}: {
  value: number | string;
  tone?: BallTone;
  size?: BallSize;
  className?: string;
}): JSX.Element {
  const text = typeof value === "number" ? String(value).padStart(2, "0") : value;
  return (
    <span
      className={cn(
        "inline-grid shrink-0 select-none place-items-center rounded-full font-mono font-bold leading-none tabular-nums",
        SIZE_CLASS[size],
        TONE_CLASS[tone],
        className,
      )}
    >
      {text}
    </span>
  );
}
