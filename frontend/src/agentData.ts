import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, settings, type useText } from "./core";
export type Options = {
  models: string[];
  deepseek?: string | null;
  file_models?: Record<string, boolean>;
  folders: Record<string, string>;
  worlds: string[];
  picker: boolean;
  controller?: boolean;
  controller_status?: ControllerStatus;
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
export type ControllerStatus = {
  status:
    "unconfigured" | "configured" | "loading" | "ready" | "idle" | "fallback";
  issue?: string | null;
};
export type Decision = {
  unit?: "line" | "page";
  raw_action?: string;
  prompt_tokens?: number;
  issue?: string;
  verified_page?: boolean;
  refined?: boolean;
  source: "controller" | "rules" | "fallback";
  action: string;
  category: string;
  allowed: string[];
  scores: Record<string, number>;
  latency_ms?: number;
  expanded?: number;
  verified?: boolean;
};
export type Plan = {
  phase: "plan" | "repair" | "run" | "finish" | "done";
  error?: string;
  steps: {
    args: Record<string, string | string[] | number>;
    state: string;
    seq?: number;
    tries: number;
  }[];
};
export type TableResult = {
  worksheets?: Record<string, string>;
  columns: string[];
  rows: string[][];
  sources: Record<string, [number, number]>;
  scanned: number;
  matched?: number;
  counts?: Record<string, number>;
  metric?: string;
  truncated?: boolean;
  total?: string;
};
export type PatchResult = {
  diff: string;
  same: boolean;
  added: number;
  removed: number;
};
export type Row = {
  tool?: string;
  sheets?: Record<string, string>;
  native?: {
    kind: "python" | "browse" | "organize" | "convert";
    input?: string;
    sheet?: string;
    output?: string;
    code?: string;
    records?: number;
    title?: string;
    source?: string;
    path?: string;
    move?: boolean;
    skipped?: boolean;
    headings?: string[];
    links?: [string, string][];
    url?: string;
    matched?: number;
    lines?: number;
    truncated?: boolean;
  };
  files?: string[];
  plan?: Plan;
  data?: TableResult | PatchResult;
  file?: { name: string; bytes: number };
  model?: string;
  calls?: number;
  tokens?: number;
  automatic?: boolean;
  parent_seq?: number;
  reused?: number;
  decision?: Decision;
  scoring?: boolean;
  prior_decision?: Decision;
  boundary?: string;
  seq: number;
  type: string;
  text: string;
  at: string;
  state?: string;
  args?: Record<string, any>;
  deps?: string[];
  side?: string;
};
export type Thread = Summary & {
  resume?: number | null;
  requests_used?: number | null;
  calls?: number;
  tokens?: number;
  expired?: boolean;
  events: Row[];
  pending: {
    seq?: number;
    path?: string;
    diff?: string;
    kind?: string;
    input?: string;
    sheet?: string;
    move?: boolean;
    size?: number;
  };
};
export type Locales = ReturnType<typeof useText>;
export const busy = (s?: string) =>
  ["running", "stopping", "applying"].includes(s || "");
export const uri = (key: string) => "agent/threads/" + key;
export const cloudModel = "deepseek-flash";
export const paidModels: Record<string, string> = {
  [cloudModel]: "DeepSeek Flash",
  "deepseek-v4-pro": "DeepSeek V4 Pro",
  "gpt-5.4-mini": "GPT-5.4 mini",
  "gpt-5.4": "GPT-5.4",
};
export const isPaid = (name?: string) =>
  !!name && Object.hasOwn(paidModels, name);
export const modelName = (name?: string) =>
  name === "local-tools"
    ? settings.getState().lang === "en"
      ? "Local tools"
      : "本地工具"
    : name && isPaid(name)
      ? paidModels[name]
      : name;
export function stateName(t: Locales, k: string) {
  const labels: Record<string, string> = {
    blocked: t(
      "步骤未通过检查，已暂停。可修正源文件后继续，或补充指令。",
      "A step needs attention. Fix the source and resume or send revised instructions.",
    ),
    resumed: t("已从检查点继续", "Resumed from checkpoint"),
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
      "已拒绝，未执行这次操作。",
      "Rejected. This operation did not run.",
    ),
    running: t("执行中", "Running"),
    applying: t("正在应用并核验", "Applying and verifying"),
    unknown: t(
      "结果无法确认。请先核对目标，避免重复写入。",
      "Outcome unknown. Verify the target before retrying.",
    ),
    cloud_unavailable: t(
      "云端模型不可用，请检查服务端配置。",
      "Cloud model unavailable. Check server settings.",
    ),
    cloud_sensitive: t(
      "检测到可能的凭据，已阻止外发。",
      "Potential credentials detected. Nothing was sent.",
    ),
    cloud_response: t(
      "模型未返回有效的操作，已暂停。",
      "The model returned an invalid action. Task paused.",
    ),
    openai_auth: t(
      "OpenAI 鉴权失败，请检查服务端配置。",
      "OpenAI rejected the server credential.",
    ),
    openai_balance: t("OpenAI 余额不足。", "Insufficient OpenAI balance."),
    openai_rate: t(
      "OpenAI 达到请求或额度限制。",
      "OpenAI request or quota limit reached.",
    ),
    openai_connection: t(
      "OpenAI 连接失败或超时。",
      "OpenAI connection failed or timed out.",
    ),
    openai_service: t(
      "OpenAI 无法完成请求，请检查模型访问权限。",
      "OpenAI request failed. Check model access.",
    ),
    openai_response: t(
      "OpenAI 没有返回完整的可用结果。",
      "OpenAI returned an incomplete or invalid result.",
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
      "文件已变化，先前的结果或批准已失效。请核对后继续。",
      "File changed. Approval expired. Read and review again.",
    ),
    valid: t("已确认", "Verified"),
    failed: t("失败", "Failed"),
  };
  return labels[k] || k;
}
export function toolName(t: Locales, r: Row) {
  const labels: Record<string, string> = {
    python: t("运行 Python", "Run Python"),
    browse: t("读取网页", "Read a page"),
    organize: r.args?.move
      ? t("移动文件", "Move file")
      : t("分类复制", "Copy by type"),
    convert: t("转换文档", "Convert document"),
    inspect: t("检查来源", "Inspect input"),
    aggregate: t("汇总数据", "Aggregate data"),
    reconcile: t("核对记录", "Reconcile records"),
    compare: t("比较文件", "Compare files"),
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
  return [
    r.args?.path,
    r.args?.url,
    Array.isArray(r.args?.paths) ? r.args.paths.join(" + ") : "",
    r.args?.query,
    r.args?.key,
    r.args?.group_by,
    r.args?.column,
    r.args?.app,
    r.args?.api,
  ]
    .filter((x) => typeof x === "string")
    .join(" · ");
}

export function progressText(t: Locales, current: Thread) {
  if (current.status !== "running") return stateName(t, current.status);
  const last = current.events.at(-1);
  if (last?.type === "tool" && last.state === "running") {
    if (last.scoring)
      return t(
        "GAIT 7B 正在本机判断下一步…",
        "GAIT 7B is evaluating the next step locally…",
      );
    if (last.boundary === "pre_commit")
      return t(
        "GAIT 正在本机检查写入提案，尚未写入…",
        "GAIT is checking the proposed write locally. Nothing has been written.",
      );
    if (last.boundary)
      return t(
        "GAIT 正在本机检查执行结果…",
        "GAIT is checking the result on this device…",
      );
    return (
      (current.workspace === "world"
        ? "AppWorld"
        : t("本机工具", "Local tool")) +
      " · " +
      toolName(t, last)
    );
  }
  const task = [...current.events]
    .reverse()
    .find((row) => row.type === "user")?.plan;
  if (task?.phase === "run")
    return t(
      "核对输入并执行本机工具…",
      "Checking inputs and running local tools…",
    );
  if (current.model === "local-tools")
    return t("正在本机执行…", "Running locally…");
  const name = modelName(current.model) || current.model;
  if (task && isPaid(current.model)) {
    if (!current.requests_used)
      return t("正在本机核对文件版本…", "Verifying local input versions…");
    return t(
      "等待 " +
        name +
        " 响应 · 本次确认后第 " +
        current.requests_used +
        " 个请求",
      "Waiting for " +
        name +
        " · Request " +
        current.requests_used +
        " since approval",
    );
  }
  return isPaid(current.model)
    ? t(
        name + " 处理中 · 已返回 " + (current.calls || 0) + " 次",
        name + " working · " + (current.calls || 0) + " responses",
      )
    : t(
        "等待本机模型 " + name + " 响应…",
        "Waiting for " + name + " on this device…",
      );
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
    [
      "error",
      "unknown",
      "interrupted",
      "invalidated",
      "limit",
      "blocked",
    ].includes(r.status) ||
    /^(deepseek|openai|cloud)_/.test(r.status)
  );
}

export function shortStatus(t: Locales, r: Summary) {
  if (r.status === "blocked") return t("需处理", "Blocked");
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

export function taskProblem(t: Locales, error: string) {
  let detail = /^CSV line (\d+) has a different column count/.exec(error);
  if (detail)
    return t(
      "CSV 第 " + detail[1] + " 行的列数与表头不同，请修正后继续。",
      error,
    );
  detail = /^Invalid number in (.+), data row (\d+)/.exec(error);
  if (detail)
    return t(
      detail[1] +
        " 的第 " +
        detail[2] +
        " 条记录无法转换为数字，请检查列名和数值。",
      error,
    );
  detail = /^Unknown column\. Available: (.+)/.exec(error);
  if (detail) return t("找不到指定列。可用的列有 " + detail[1] + "。", error);
  const options: [RegExp, string][] = [
    [/^No selectable PDF/, "此 PDF 没有可提取的文字，扫描件需要先做文字识别。"],
    [/^Encrypted PDF/, "暂不支持加密 PDF。"],
    [
      /^Document parser|^Document unreadable|^unsupported_document|^Use an unencrypted/,
      "无法读取这份文件。请检查格式、大小或加密状态。",
    ],
    [
      /^Private or reserved network/,
      "此域名解析到了非公网地址，已拦截访问。可将网页保存为 HTML 后离线读取。",
    ],
    [/^Redirect blocked/, "已拦截网页跳转，请直接提供最终的 HTTPS 地址。"],
    [/^Website TLS/, "网页证书验证失败，已停止访问。"],
    [
      /^Website unavailable|^Cannot reach/,
      "无法访问这个网址，检查网络和地址后重试。",
    ],
    [/^Install Chrome/, "请先安装 Chrome、Edge 或 Playwright Chromium。"],
    [
      /^TimeoutError|^Local worker unavailable/,
      "执行超时或本地工具不可用，请检查运行环境与资源限制。",
    ],
    [/^This module|^Host access/, "隔离 Python 不支持这个模块或系统操作。"],
    [/^MemoryError|^Python output/, "代码运行超过内存或输出限制。"],
    [/^Select a visible worksheet/, "请选择文件中存在的可见工作表。"],
    [
      /^Choose a new file|^Choose a different/,
      "请使用一个新的输出文件名或格式。",
    ],
    [/^Source changed/, "输入文件已更新，继续时会重做受影响的步骤。"],
    [
      /^A saved output changed/,
      "已保存的文件又发生了变化，请先核对文件再开始新任务。",
    ],
    [
      /^(File excluded|Excluded by privacy|Result exceeds)/,
      "内容触发了隐私或大小限制，请检查所选文件。",
    ],
    [
      /^Keys must be non-empty/,
      "用来核对的列包含空值或重复值，请选择每条记录唯一的列。",
    ],
    [
      /^(Schemas differ|Choose a column present)/,
      "两份表的列名不同，请指定两份文件共有的列。",
    ],
    [
      /^(Read the full current file|Read the current version)/,
      "覆盖前需要完整读取当前版本，也可以指定新的输出文件名。",
    ],
    [/^More than 100,000/, "超过 10 万条记录，请缩小输入范围。"],
    [/^More than 1,000 groups/, "超过 1,000 个分组，请使用取值更少的列。"],
    [/^Malformed CSV/, "CSV 格式有误，请检查引号和分隔符。"],
    [/^Too many differences/, "差异过多，请指定单列或缩小输入范围。"],
    [
      /^(Use only reviewed files|Choose only files)/,
      "只能使用已选文件。请检查所选文件后重试。",
    ],
    [/^Only new files/, "只能创建新文件或编辑已核对的输入。"],
    [/^Already saved/, "请核对输出路径，避免重复保存。"],
    [/^Diff is too large/, "差异过多，请改用关键词检索。"],
    [/^Tool unavailable/, "工具未能执行。请核对文件类型、文件名和内容。"],
    [
      /^Invalid tool field|^Unexpected field|^Use a positive|^Use exact|^Unsupported step|^Return a list|^Correct the failed/,
      "模型的操作参数未通过检查，请核对任务或切换模型。",
    ],
  ];
  const match = options.find(([re]) => re.test(error));
  return match ? t(match[1], error) : error;
}
