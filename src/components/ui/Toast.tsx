import { AlertCircle, CheckCircle2, Info } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

import { ToastContext, type ToastContextValue, type ToastTone } from "./useToast";

interface ToastState {
  id: number;
  message: string;
  tone: ToastTone;
}

const TONE_DURATION: Record<ToastTone, number> = {
  info: 3800,
  success: 3800,
  error: 5200,
};

export function ToastProvider({ children }: { children: ReactNode }): JSX.Element {
  const [toast, setToast] = useState<ToastState | null>(null);
  const timerRef = useRef<number | null>(null);
  const idRef = useRef(0);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const showToast = useCallback(
    (message: string, tone: ToastTone = "info") => {
      const text = message.trim();
      if (!text) return;
      clearTimer();
      idRef.current += 1;
      const id = idRef.current;
      setToast({ id, message: text, tone });
      timerRef.current = window.setTimeout(() => {
        setToast((current) => (current?.id === id ? null : current));
        timerRef.current = null;
      }, TONE_DURATION[tone]);
    },
    [clearTimer],
  );

  useEffect(() => clearTimer, [clearTimer]);

  const value = useMemo<ToastContextValue>(() => ({ showToast }), [showToast]);

  const Icon = toast?.tone === "error" ? AlertCircle : toast?.tone === "success" ? CheckCircle2 : Info;

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="pointer-events-none fixed inset-x-0 bottom-[calc(136px+env(safe-area-inset-bottom,0px))] z-[70] flex justify-center px-4 md:bottom-10"
      >
        {toast && (
          <div
            key={toast.id}
            role="status"
            className={cn(
              "flex max-w-[calc(100vw-32px)] items-start gap-2 rounded-2xl px-4 py-2.5 text-xs font-medium shadow-xl",
              "animate-in fade-in-0 slide-in-from-bottom-2 duration-200",
              toast.tone === "error"
                ? "bg-red-600 text-white"
                : "bg-foreground text-background",
            )}
          >
            <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 break-words leading-relaxed">{toast.message}</span>
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}
