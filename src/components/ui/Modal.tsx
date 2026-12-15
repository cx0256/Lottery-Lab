import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { cn } from "@/lib/utils";

export type ModalSize = "xs" | "sm" | "md" | "lg" | "xl";

const SIZE_CLASS: Record<ModalSize, string> = {
  xs: "max-w-xs",
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
  xl: "max-w-2xl",
};

/** 当前打开的弹窗栈：只有最上层响应 Esc 与焦点循环。 */
const modalStack: symbol[] = [];
let scrollLockCount = 0;
let previousBodyOverflow = "";

function lockBodyScroll(): void {
  if (typeof document === "undefined") return;
  if (scrollLockCount === 0) {
    previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  scrollLockCount += 1;
}

function unlockBodyScroll(): void {
  if (typeof document === "undefined") return;
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0) {
    document.body.style.overflow = previousBodyOverflow;
  }
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "textarea:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

export interface ModalProps {
  onClose: () => void;
  children: ReactNode;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  size?: ModalSize;
  /** sheet：手机端底部抽屉；center：居中对话框 */
  variant?: "sheet" | "center";
  zIndex?: number;
  dismissOnBackdrop?: boolean;
  /** 追加到面板上的类名（如 padding、overflow-y-auto、max-h 等） */
  className?: string;
  overlayClassName?: string;
}

/**
 * 统一弹窗 / 底部抽屉：
 * - 渲染到 body，避免被父级 overflow / transform 裁剪；
 * - 打开时锁定背景滚动，关闭后恢复；
 * - 支持 Esc 关闭、点击遮罩关闭、基础焦点循环；
 * - 手机端默认底部弹出，桌面端居中显示。
 */
export function Modal({
  onClose,
  children,
  ariaLabel,
  ariaLabelledBy,
  size = "md",
  variant = "sheet",
  zIndex = 50,
  dismissOnBackdrop = true,
  className,
  overlayClassName,
}: ModalProps): JSX.Element | null {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const tokenRef = useRef<symbol>(Symbol("modal"));

  useEffect(() => {
    if (typeof document === "undefined") return;
    const token = tokenRef.current;
    modalStack.push(token);
    lockBodyScroll();
    const previousActive =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    const focusTimer = window.setTimeout(() => panel?.focus({ preventScroll: true }), 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== token) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const focusables = Array.from(
        panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (focusables.length === 0) {
        event.preventDefault();
        panel.focus({ preventScroll: true });
        return;
      }
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || active === panel || !panel.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", handleKeyDown);
      const index = modalStack.lastIndexOf(token);
      if (index >= 0) modalStack.splice(index, 1);
      unlockBodyScroll();
      if (previousActive && document.contains(previousActive)) {
        previousActive.focus({ preventScroll: true });
      }
    };
  }, []);

  if (typeof document === "undefined") return null;

  const handleBackdropMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    if (!dismissOnBackdrop) return;
    if (event.target === event.currentTarget) onCloseRef.current();
  };

  return createPortal(
    <div
      className={cn(
        "fixed inset-0 flex justify-center bg-black/50 backdrop-blur-[1px]",
        "animate-in fade-in-0 duration-150",
        variant === "sheet" ? "items-end sm:items-center sm:p-4" : "items-center p-4",
        overlayClassName,
      )}
      style={{ zIndex }}
      onMouseDown={handleBackdropMouseDown}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        tabIndex={-1}
        className={cn(
          "relative flex max-h-[88dvh] w-full flex-col overflow-hidden bg-card shadow-2xl outline-none",
          "animate-in fade-in-0 zoom-in-95 duration-150",
          variant === "sheet" ? "rounded-t-2xl sm:rounded-2xl" : "rounded-2xl",
          SIZE_CLASS[size],
          className,
        )}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
