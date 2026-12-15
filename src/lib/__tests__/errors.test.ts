import { describe, expect, it } from "vitest";

import { formatError } from "@/lib/errors";

describe("formatError", () => {
  it("提取字符串错误并去掉多余空白", () => {
    expect(formatError("  网络不可用  ")).toBe("网络不可用");
  });

  it("提取 Error.message 并去掉 Error: 前缀", () => {
    expect(formatError(new Error("Error: 同步失败"))).toBe("同步失败");
  });

  it("支持带 message 字段的对象", () => {
    expect(formatError({ message: "云端登录已过期" })).toBe("云端登录已过期");
  });

  it("空值与空字符串回退到默认文案", () => {
    expect(formatError(null)).toBe("操作失败，请稍后重试");
    expect(formatError("   ")).toBe("操作失败，请稍后重试");
    expect(formatError({}, "自定义失败")).toBe("自定义失败");
  });

  it("避免输出 [object Object]", () => {
    expect(formatError("[object Object]")).toBe("操作失败，请稍后重试");
  });
});
