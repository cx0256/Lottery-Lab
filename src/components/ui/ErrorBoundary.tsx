import { AlertTriangle, RotateCcw } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";

import { formatError } from "@/lib/errors";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** 顶层错误边界：渲染异常时给出可恢复的提示页，避免整屏白屏。 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("页面渲染出错：", error, info);
  }

  private handleRetry = (): void => {
    this.setState({ error: null });
  };

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;

    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-background p-6">
        <div className="w-full max-w-sm space-y-3 rounded-2xl border border-border bg-card p-5 text-center shadow-sm">
          <AlertTriangle className="mx-auto h-8 w-8 text-amber-500" aria-hidden />
          <h1 className="text-base font-bold">页面暂时出了点问题</h1>
          <p className="break-words text-xs leading-relaxed text-muted-foreground">
            {formatError(this.state.error, "界面渲染出现异常，请重试或刷新应用。")}
          </p>
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="min-h-[40px] flex-1 rounded-xl border border-border text-xs font-medium transition hover:bg-secondary"
            >
              重试
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-brand text-xs font-semibold text-brand-foreground transition hover:brightness-105"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden />
              刷新页面
            </button>
          </div>
        </div>
      </div>
    );
  }
}
