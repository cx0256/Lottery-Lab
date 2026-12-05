import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";

type PresetKey = "360" | "390" | "412" | "desktop";

interface DevicePreset {
  key: PresetKey;
  label: string;
  width: number;
  maxHeight: number;
}

const PRESET_STORAGE_KEY = "lottery-lab.dev-phone-preset.v1";
const ROUTE_SYNC_EVENT = "lotterylab-route-sync";

const PRESETS: readonly DevicePreset[] = [
  { key: "360", label: "小屏 360", width: 360, maxHeight: 740 },
  { key: "390", label: "标准手机 390", width: 390, maxHeight: 844 },
  { key: "412", label: "安卓大屏 412", width: 412, maxHeight: 915 },
  { key: "desktop", label: "宽屏网页", width: 0, maxHeight: 0 },
];

function loadSavedPreset(): PresetKey {
  try {
    const raw = window.localStorage.getItem(PRESET_STORAGE_KEY);
    if (raw === "360" || raw === "390" || raw === "412" || raw === "desktop") {
      return raw;
    }
  } catch {
    // Ignore storage access failures in restricted frames.
  }
  return "390";
}

function savePreset(key: PresetKey): void {
  try {
    window.localStorage.setItem(PRESET_STORAGE_KEY, key);
  } catch {
    // Ignore storage access failures.
  }
}

function IframeRouteSync(): null {
  const location = useLocation();

  useEffect(() => {
    const next = `${location.pathname}${location.search}${location.hash}` || "/";
    try {
      window.top?.history.replaceState(null, "", next);
      window.top?.dispatchEvent(
        new CustomEvent<string>(ROUTE_SYNC_EVENT, { detail: next }),
      );
    } catch {
      // Ignore cross-origin errors if embedded externally.
    }
  }, [location.pathname, location.search, location.hash]);

  return null;
}

function DevPhoneOuter({ children }: { children: React.ReactNode }): JSX.Element {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [presetKey, setPresetKey] = useState<PresetKey>(() => loadSavedPreset());
  const [windowSize, setWindowSize] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  const [initialSrc] = useState(
    () => `${window.location.pathname}${window.location.search}${window.location.hash}` || "/",
  );
  const [currentRoute, setCurrentRoute] = useState(initialSrc);

  useEffect(() => {
    const onResize = () => {
      setWindowSize({ width: window.innerWidth, height: window.innerHeight });
    };
    const onRouteSync = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      if (typeof detail === "string" && detail) {
        setCurrentRoute(detail);
      }
    };

    window.addEventListener("resize", onResize);
    window.addEventListener(ROUTE_SYNC_EVENT, onRouteSync);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener(ROUTE_SYNC_EVENT, onRouteSync);
    };
  }, []);

  const selectPreset = (next: PresetKey) => {
    setPresetKey(next);
    savePreset(next);
  };

  // Avoid double-framing when already opened inside a narrow mobile viewport.
  if (windowSize.width < 640) {
    return <>{children}</>;
  }

  if (presetKey === "desktop") {
    return (
      <>
        {children}
        <button
          type="button"
          onClick={() => selectPreset("390")}
          className="fixed bottom-4 right-4 z-50 rounded-full border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-100 shadow-lg transition hover:bg-zinc-800"
        >
          📱 切回手机模式
        </button>
      </>
    );
  }

  const activePreset = PRESETS.find((p) => p.key === presetKey) ?? PRESETS[1];
  const effectiveHeight = Math.max(
    540,
    Math.min(activePreset.maxHeight, windowSize.height - 76),
  );

  return (
    <div className="flex h-[100dvh] w-full flex-col items-center overflow-hidden bg-zinc-900 text-zinc-100">
      <header className="flex h-11 w-full shrink-0 items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-950/90 px-4 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 font-semibold text-zinc-100">📱 手机视图预览</span>
          <span className="shrink-0 rounded bg-zinc-800 px-2 py-0.5 font-mono text-[11px] text-zinc-300">
            {activePreset.width} × {effectiveHeight}
          </span>
          <span
            className="truncate rounded bg-zinc-800/70 px-2 py-0.5 font-mono text-[11px] text-zinc-400"
            title={currentRoute}
          >
            {currentRoute}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {PRESETS.map((preset) => (
            <button
              key={preset.key}
              type="button"
              onClick={() => selectPreset(preset.key)}
              className={
                preset.key === presetKey
                  ? "rounded-md bg-emerald-600 px-2.5 py-1 font-medium text-white shadow-sm"
                  : "rounded-md bg-zinc-800 px-2.5 py-1 text-zinc-300 transition hover:bg-zinc-700 hover:text-white"
              }
            >
              {preset.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              try {
                iframeRef.current?.contentWindow?.location.reload();
              } catch {
                // Ignore reload error.
              }
            }}
            className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-zinc-200 transition hover:bg-zinc-800"
          >
            刷新
          </button>
        </div>
      </header>

      <div className="flex min-h-0 w-full flex-1 items-center justify-center p-2">
        <div className="overflow-hidden rounded-[32px] border-[6px] border-zinc-800 bg-background shadow-2xl">
          <iframe
            ref={iframeRef}
            title="Lottery Lab Mobile Preview"
            src={initialSrc}
            allow="clipboard-write; web-share"
            style={{
              width: `${activePreset.width}px`,
              height: `${effectiveHeight}px`,
              border: 0,
              display: "block",
            }}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Development-only phone simulator shell for previewing the mobile UI inside a
 * desktop browser tab without DevTools device emulation.
 */
export function DevPhoneShell({ children }: { children: React.ReactNode }): JSX.Element {
  const isDevBrowser =
    import.meta.env.DEV &&
    typeof window !== "undefined" &&
    !("__TAURI_INTERNALS__" in window);

  if (!isDevBrowser) {
    return <>{children}</>;
  }

  const isIframe = window.self !== window.top;
  if (isIframe) {
    return (
      <>
        <IframeRouteSync />
        {children}
      </>
    );
  }

  return <DevPhoneOuter>{children}</DevPhoneOuter>;
}
