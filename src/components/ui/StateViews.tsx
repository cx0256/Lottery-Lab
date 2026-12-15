import { AlertCircle, Inbox, Loader2, RefreshCw } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export function LoadingState({
  label = "正在加载…",
  className,
}: {
  label?: string;
  className?: string;
}): JSX.Element {
  return (
    <div
      role="status"
      className={cn(
        "flex items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 py-8 text-xs text-muted-foreground",
        className,
      )}
    >
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
      <span>{label}</span>
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
  retryLabel = "重试",
  className,
}: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}): JSX.Element {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center gap-2.5 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-6 text-center text-xs text-destructive",
        className,
      )}
    >
      <AlertCircle className="h-5 w-5 shrink-0" aria-hidden />
      <p className="max-w-full break-words leading-relaxed">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-destructive/40 bg-card px-3 font-medium text-foreground transition hover:bg-secondary"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          {retryLabel}
        </button>
      )}
    </div>
  );
}

export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  action,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}): JSX.Element {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-card px-4 py-8 text-center",
        className,
      )}
    >
      <Icon className="h-6 w-6 text-muted-foreground/60" aria-hidden />
      <p className="text-sm font-semibold text-foreground">{title}</p>
      {description && (
        <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">{description}</p>
      )}
      {action}
    </div>
  );
}
