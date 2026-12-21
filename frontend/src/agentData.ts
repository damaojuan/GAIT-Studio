import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type useText } from "./core";
export type Options = {
  models: string[];
  deepseek?: string | null;
  folders: Record<string, string>;
  worlds: string[];
  picker: boolean;
};
export type Summary = {
  id: string;
  space: string;
  workspace: string;
  title: string;
  model: string;
  label: string;
  status: string;
  issues?: number;
  match?: string | null;
  updated: string;
};
export type Row = {
  model?: string;
  calls?: number;
  tokens?: number;
  reused?: number;
  seq: number;
  type: string;
  text: string;
  at: string;
  state?: string;
  args?: Record<string, any>;
  side?: string;
};
export type Thread = Summary & {
  calls?: number;
  tokens?: number;
  expired?: boolean;
  events: Row[];
  pending: { seq?: number; path?: string; diff?: string };
};
export type Locales = ReturnType<typeof useText>;
export const busy = (s?: string) =>
  ["running", "stopping", "applying"].includes(s || "");
export const uri = (key: string) => "agent/threads/" + key;
export const cloudModel = "deepseek-flash";
export const modelName = (name?: string) =>
  name === cloudModel ? "DeepSeek Flash" : name;
export function stateName(t: Locales, k: string) {
  const labels: Record<string, string> = {
    approved: t("已批准", "Approved"),
    done: t("已回复", "Answered"),
    continued: t(
      "这条指令后又收到了补充指令，回答见后续轮次。",
      "Another instruction arrived before the reply. Check the following turn.",
    ),
    interrupted: t(
      "服务重启，先检查最后一次操作，再新建会话。",
      "Service restarted. Check the last action before starting a new chat.",
    ),
    stopped: t("已停止", "Stopped"),
    stopping: t(
      "正在停止，等待当前操作返回",
      "Stopping after the current operation",
    ),
    rejected: t(
      "已拒绝，未执行这次写入。",
      "Rejected. This write was not executed.",
    ),
    running: t("执行中", "Running"),
    applying: t("正在应用并核验", "Applying and verifying"),
    unknown: t(
      "结果无法确认。请先核对目标，避免重复写入。",
      "Outcome unknown. Verify the target before retrying.",
    ),
    deepseek_auth: t(
      "DeepSeek 鉴权失败，请检查服务端密钥与访问权限。",
      "DeepSeek rejected the API key or access permissions.",
    ),
    deepseek_balance: t(
      "DeepSeek 余额不足。",
      "Insufficient DeepSeek balance.",
    ),
    deepseek_rate: t(
      "DeepSeek 请求过于频繁，请稍后重试。",
      "DeepSeek rate limit reached. Try again later.",
    ),
    deepseek_sensitive: t(
      "检测到可能的凭据，已阻止这次云端请求。",
      "Potential credentials detected. Cloud request blocked.",
    ),
    deepseek_unavailable: t(
      "DeepSeek 未启用或未配置密钥。",
      "DeepSeek is disabled or missing its key.",
    ),
    deepseek_connection: t(
      "未能连接到 DeepSeek，或等待响应超时。",
      "DeepSeek connection failed or timed out.",
    ),
    deepseek_response: t(
      "DeepSeek 返回的动作无法解析，已停止。",
      "Stopped because the DeepSeek action could not be parsed.",
    ),
    deepseek_service: t(
      "DeepSeek 未能处理本次请求。",
      "DeepSeek could not process this request.",
    ),
    error: t(
      "执行中断。请检查模型或工具连接后重试。",
      "Execution failed. Check your model and tools.",
    ),
    limit: t(
      "已达到单轮操作上限，可发送指令继续。",
      "Action limit reached. Send a follow-up to continue.",
    ),
    approval: t("等待批准", "Approval needed"),
    invalidated: t(
      "目标文件已变化，旧批准已失效。请重新读取并确认。",
      "File changed. Approval expired. Read and review again.",
    ),
    valid: t("已确认", "Verified"),
    failed: t("失败", "Failed"),
  };
  return labels[k] || k;
}
export function toolName(t: Locales, r: Row) {
  const labels: Record<string, string> = {
    list: t("列出目录", "List files"),
    search: t("搜索内容", "Search files"),
    read: t("读取文件", "Read file"),
    check: t("语法检查", "Syntax check"),
    csv: t("统计 CSV", "Analyze CSV"),
    write: r.args?.approved
      ? t("写入并回读", "Write and verify")
      : t("准备文件变更", "Propose changes"),
    apps: t("查看应用", "List apps"),
    apis: t("查询接口", "List APIs"),
    schema: t("查询参数", "Read schema"),
    call: t("调用应用", "Call app"),
    collect: t("批量查询", "Query collection"),
  };
  return labels[r.args?.action] || r.args?.action || "";
}
export function target(r: Row) {
  return [r.args?.path, r.args?.query, r.args?.app, r.args?.api]
    .filter((x) => typeof x === "string")
    .join(" · ");
}

export function useHistory() {
  return useQuery({
    queryKey: ["agent/threads"],
    queryFn: () => api<Summary[]>("agent/threads"),
    refetchInterval: 4500,
    staleTime: 0,
  });
}
export function useThread(id: string, interval = 450, updated?: string) {
  const query = useQuery({
    queryKey: [uri(id)],
    queryFn: () => api<Thread>(uri(id)),
    enabled: !!id,
    refetchInterval: (q) => (busy(q.state.data?.status) ? interval : false),
    staleTime: 0,
  });
  // An approval or a follow-up can arrive in another tab while this thread is idle.
  useEffect(() => {
    if (id && updated && query.data?.updated && updated > query.data.updated)
      void query.refetch();
  }, [id, updated]);
  return query;
}

export function spaceName(r: Summary) {
  return r.workspace === "world" ? "AppWorld · " + r.label : r.label;
}

export function matchesSearch(r: Summary, query: string) {
  const haystack = [r.title, spaceName(r), r.model, modelName(r.model)]
    .join(" ")
    .toLowerCase();
  return query
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((w) => haystack.includes(w));
}

export function hasIssue(r: Summary) {
  return (
    !!r.issues ||
    ["error", "unknown", "interrupted", "invalidated", "limit"].includes(
      r.status,
    ) ||
    r.status.startsWith("deepseek_")
  );
}

export function shortStatus(t: Locales, r: Summary) {
  if (r.status === "approval") return t("待批准", "Review");
  if (busy(r.status)) return t("执行中", "Running");
  if (r.status === "rejected") return t("已拒绝", "Rejected");
  if (r.status === "stopped") return t("已停止", "Stopped");
  if (r.status === "continued") return t("已补充指令", "Follow-up");
  if (r.status === "limit") return t("达到上限", "Step limit");
  if (r.status === "unknown") return t("待核验", "Unverified");
  if (hasIssue(r)) return t("有异常", "Issues");
  return r.status === "done" ? t("已回复", "Answered") : stateName(t, r.status);
}

export type AgentEntry = { space: string; id: string; draft?: string };
export function savedDraft(space: string) {
  const drafts = JSON.parse(sessionStorage.getItem("agent.drafts") || "{}");
  return drafts[space + "/"] || "";
}
