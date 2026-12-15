/**
 * 把来自 Tauri IPC、网络请求或未知异常的错误统一转成可读中文提示，
 * 避免界面出现 "[object Object]" 或裸露的 "Error: ..."。
 */
export function formatError(
  error: unknown,
  fallback = "操作失败，请稍后重试",
): string {
  if (error === null || error === undefined) return fallback;

  if (typeof error === "string") {
    return normalize(error, fallback);
  }

  if (error instanceof Error) {
    return normalize(error.message, fallback);
  }

  if (typeof error === "object") {
    const record = error as Record<string, unknown>;
    for (const key of ["message", "error", "detail", "reason"]) {
      const value = record[key];
      if (typeof value === "string") {
        const normalized = normalize(value, "");
        if (normalized) return normalized;
      }
    }
    try {
      const json = JSON.stringify(error);
      if (json && json !== "{}") return normalize(json, fallback);
    } catch {
      // 循环引用等无法序列化的对象直接回退到默认文案
    }
    return fallback;
  }

  return normalize(String(error), fallback);
}

function normalize(raw: string, fallback: string): string {
  const trimmed = raw.trim().replace(/^Error:\s*/i, "");
  if (!trimmed || trimmed === "[object Object]") return fallback;
  return trimmed;
}
