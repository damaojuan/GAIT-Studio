import { create } from "zustand";
import { persist } from "zustand/middleware";
import { QueryClient } from "@tanstack/react-query";
import i18n from "i18next";
import { initReactI18next, useTranslation } from "react-i18next";
import type { components } from "./api.generated";
export type S = components["schemas"];
export const cache = new QueryClient({
  defaultOptions: { queries: { retry: 1, staleTime: 60000 } },
});
export async function api<T>(path: string, body?: object): Promise<T> {
  const r = await fetch(
    "/api/v1/" + path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {},
  );
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}
export const settings = create<{
  dark: boolean;
  lang: string;
  set: (value: { dark?: boolean; lang?: string }) => void;
}>()(
  persist((set) => ({ dark: false, lang: "zh", set }), {
    name: "gait-studio.preferences",
  }),
);
export const words: Record<string, [string, string]> = {
  overview: ["任务复盘", "Task review"],
  failed: ["失败", "Failed"],
  valid: ["有效", "Valid"],
  invalidated: ["已失效", "Invalidated"],
  unknown: ["未知", "Unknown"],
  reused: ["已复用", "Reused"],
  duplicate: ["重复写入", "Duplicate write"],
  timeout: ["写入超时", "Write timeout"],
  error: ["错误边界", "Error boundary"],
  pagination: ["分页边界", "Pagination boundary"],
  budget: ["预算边界", "Budget boundary"],
  pre_commit: ["提交前边界", "Pre-commit boundary"],
  CONTINUE_MACRO: ["继续执行", "Continue macro"],
  PAUSE_AND_REFINE: ["暂停并细化", "Pause and refine"],
  EXPAND_READ_VERIFY: ["展开读验证", "Expand and verify"],
  COMPRESS_AND_FINISH: ["压缩并结束", "Compress and finish"],
  running: ["运行中", "Running"],
  completed: ["已完成", "Completed"],
};
void i18n.use(initReactI18next).init({
  lng: settings.getState().lang,
  keySeparator: false,
  resources: Object.fromEntries(
    ["zh", "en"].map((l, i) => [
      l,
      {
        translation: Object.fromEntries(
          Object.entries(words).map(([k, v]) => [k, v[i]]),
        ),
      },
    ]),
  ),
  interpolation: { escapeValue: false },
});
settings.subscribe((s) => {
  if (s.lang !== i18n.language) void i18n.changeLanguage(s.lang);
});
export function useText() {
  const { t, i18n } = useTranslation();
  return (a: string, b?: string): string =>
    b ? (i18n.language === "zh" ? a : b) : t(a);
}
export const num = (n: number) =>
  n.toLocaleString("en-US", { maximumFractionDigits: 1 });
