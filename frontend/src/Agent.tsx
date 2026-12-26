import LocalTools from "./LocalTools";
import { ApprovalText } from "./Native";
import { Wrench } from "lucide-react";
import { Fragment, useEffect, useState, useRef, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "react-router-dom";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import {
  ListChecks,
  PanelLeft,
  SquarePen,
  Search,
  FolderOpen,
  FolderPlus,
  Globe2,
  CircleAlert,
  History,
  ArrowUpRight,
  Settings2,
  PanelRight,
  ChevronRight,
  ChevronDown,
  ArrowUp,
  Square,
  Plus,
  ShieldCheck,
  Check,
  FileText,
  LoaderCircle,
  Terminal,
  FilePenLine,
  Database,
  Copy,
  Folder,
  X,
  RefreshCw,
  Layers3,
  MessageSquare,
  Braces,
  Cloud,
  Menu,
} from "lucide-react";
import { api, settings, useText, cache } from "./core";
import {
  ControllerBadge,
  ControllerPanel,
  DecisionView,
  decisionSource,
  useController,
} from "./Controller";
import { Button, Modal, IconBtn, DisplayControls } from "./ui";
import "./agent.css";
import { CloudReview, FileModels, type CloudPreview } from "./CloudReview";
import SpacePicker from "./SpacePicker";
import Files, { Frequencies } from "./Files";
import { frequencies } from "./results";
import ResultTable from "./ResultTable";
import { TaskInputs, TaskPlan, Evidence, ReportLink, Resume } from "./Task";
import { guidance } from "./reviewData";
import {
  busy,
  cloudModel,
  isPaid,
  modelName,
  progressText,
  stateName,
  toolName,
  target,
  uri,
  useHistory,
  useThread,
  spaceName,
  matchesSearch,
  hasIssue,
  type Options,
  type Row,
  type Thread,
  type AgentEntry,
} from "./agentData";
function Orb() {
  return (
    <svg className="orb" viewBox="0 0 152 126" aria-hidden="true" fill="none">
      <defs>
        <linearGradient id="orbitInk" x1="0" y1=".2" x2="1" y2=".8">
          <stop stopColor="#26bed3" />
          <stop offset=".38" stopColor="#4289ff" />
          <stop offset=".72" stopColor="#445be9" />
          <stop offset="1" stopColor="#9659f0" />
        </linearGradient>
      </defs>
      <g stroke="url(#orbitInk)" strokeWidth="1.25">
        {Array.from({ length: 28 }, (_, i) => {
          const f = i / 27,
            a = f * Math.PI * 2;
          return (
            <ellipse
              key={i}
              cx={76 + 12 * Math.cos(a)}
              cy={63 + 11 * Math.sin(a)}
              rx={47 + 6 * Math.cos(a)}
              ry={31 + 3 * Math.sin(a * 2)}
              transform={"rotate(" + (f * 120 - 45) + " 76 63)"}
              opacity={0.62 + 0.26 * f}
            />
          );
        })}
      </g>
    </svg>
  );
}
function Answer({ row, fallback }: { row: Row; fallback?: string }) {
  const { text, calls, tokens } = row;
  const model = row.model || fallback;
  const t = useText(),
    [copied, set] = useState(false);
  return (
    <div className="aAnswer">
      <div className="aWho">
        <img src="/logo.svg" width="21" alt="" /> GAIT
        {model && (
          <small className="aReceipt">
            {modelName(model)}
            {isPaid(model) && calls
              ? t(` · ${calls} 次调用`, ` · ${calls} calls`) +
                ` · ${(tokens || 0).toLocaleString()} tokens`
              : ""}
          </small>
        )}
      </div>
      <div className="aMarkdown">
        <Markdown
          remarkPlugins={[gfm]}
          components={{
            img: ({ alt }) => <span>{alt}</span>,
            a: ({ children }) => <span>{children}</span>,
          }}
        >
          {text}
        </Markdown>
      </div>
      <IconBtn
        label={t("复制回答", "Copy answer")}
        onClick={async () => {
          await navigator.clipboard.writeText(text);
          set(true);
          setTimeout(() => set(false), 1600);
        }}
      >
        {copied ? <Check /> : <Copy />}
      </IconBtn>
    </div>
  );
}
function Action({ row, inspect }: { row: Row; inspect: () => void }) {
  const t = useText(),
    a = row.args?.action;
  const Icon =
    a === "write"
      ? FilePenLine
      : a === "read"
        ? FileText
        : a === "search"
          ? Search
          : a === "csv" || a === "collect"
            ? Database
            : Terminal;
  return (
    <div>
      <div className="aAction">
        <details>
          <summary>
            <Icon size={16} />
            <b>
              {row.reused
                ? t("复用已确认写入", "Reuse confirmed write") +
                  " #" +
                  row.reused
                : row.automatic && row.args?.action === "csv" && row.parent_seq
                  ? t("修正列名后重试", "Retry with corrected column")
                  : row.automatic &&
                      row.args?.action === "read" &&
                      row.args?.start > 1
                    ? t("自动续读", "Auto-read")
                    : toolName(t, row)}
            </b>
            {target(row) && <span>{target(row)}</span>}
            <ChevronRight size={14} />
          </summary>
          <pre>{row.text || stateName(t, row.state || "")}</pre>
        </details>
        <button
          onClick={inspect}
          title={t("检查动作", "Inspect action")}
          className={"aState " + row.state}
        >
          {row.state === "valid" ? (
            <Check size={14} />
          ) : row.state === "running" && row.scoring ? (
            t("控制器决策中…", "Evaluating…")
          ) : (
            stateName(t, row.state || "")
          )}
        </button>
      </div>
      {row.state === "failed" && (
        <p className="aToolIssue">
          <CircleAlert size={14} />
          {guidance(t, row)}
        </p>
      )}
      {a === "collect" && <ResultTable row={row} />}
      {row.decision && (
        <button className="decisionPeek" onClick={inspect}>
          <Layers3 size={14} />
          {decisionSource(row.decision, t)} · {t(row.decision.category)} →{" "}
          {t(row.decision.action)}
          <ChevronRight size={14} />
        </button>
      )}
    </div>
  );
}
function ToolOutput({ row }: { row: Row }) {
  const data = frequencies(row),
    t = useText();
  if (!data) return <pre>{row.text}</pre>;
  return (
    <div className="aBreakdown">
      <div className="between">
        <b>{data.column}</b>
        <span>
          {data.rows} {t("行", "rows")}
        </span>
      </div>
      <Frequencies top={data.counts} />
      <details>
        <summary>{t("原始返回", "Raw output")}</summary>
        <pre>{row.text}</pre>
      </details>
    </div>
  );
}

function FileChange({ diff }: { diff: string }) {
  return (
    <pre className="aDiff" tabIndex={0}>
      {diff.split("\n").map((line, index) => {
        const css =
          index < 2 || line.startsWith("@@")
            ? "meta"
            : line.startsWith("+")
              ? "add"
              : line.startsWith("-")
                ? "remove"
                : "";
        return (
          <span key={index} className={css}>
            {index > 0 && "\n"}
            {line}
          </span>
        );
      })}
    </pre>
  );
}

function Proof({
  rows,
  selected,
  close,
}: {
  rows: Row[];
  selected: number;
  close: () => void;
}) {
  const t = useText();
  const highlight = (rows.filter((x) => x.decision).at(-1) || rows.at(-1))?.seq;
  return (
    <div className="aProof">
      <div className="between">
        <h2>{t("执行检查器", "Inspector")}</h2>
        <IconBtn label={t("关闭", "Close")} onClick={close}>
          <X />
        </IconBtn>
      </div>
      <p>
        {t("工具调用与证据", "Tool calls and evidence")} · {rows.length}
      </p>
      {!rows.length && (
        <div className="aNo">
          <Layers3 />
          {t(
            "执行后可在这里核对每一步操作。",
            "Inspect each action here once a task runs.",
          )}
        </div>
      )}
      {rows.map((r) => (
        <details
          key={r.seq}
          open={selected === r.seq || (selected === 0 && highlight === r.seq)}
        >
          <summary>
            <span className={"dot " + r.state} /> #{r.seq} {toolName(t, r)}
          </summary>
          <p>
            {new Date(r.at).toLocaleTimeString()} ·{" "}
            {stateName(t, r.state || "")}
          </p>
          {r.parent_seq && (
            <p className="gDeps">
              {t("接续步骤", "Follows step")} #{r.parent_seq}
            </p>
          )}
          {r.prior_decision && <DecisionView data={r.prior_decision} />}
          {r.decision && <DecisionView data={r.decision} />}
          {!!r.deps?.length && (
            <p className="gDeps">
              {t("依据", "Based on")} ·{" "}
              {r.deps
                .map((k) => (k.startsWith("file:") ? k.slice(5) : "#" + k))
                .join(" · ")}
            </p>
          )}
          <pre>{JSON.stringify(r.args, null, 2)}</pre>
          {r.text && <ToolOutput row={r} />}
        </details>
      ))}
    </div>
  );
}
function Hint({ children }: { children: ReactNode }) {
  return <div className="aHint">{children}</div>;
}
export default function Agent() {
  const t = useText(),
    { lang } = settings();
  const navigate = useNavigate(),
    location = useLocation();
  const [entry] = useState<AgentEntry | undefined>(
    () => location.state?.agentEntry,
  );
  const [space, switchSpace] = useState(
    () => entry?.space || localStorage.getItem("agent.space") || "project",
  );
  const [threads, remember] = useState<Record<string, string>>(() => {
    const recent = JSON.parse(localStorage.getItem("agent.recent") || "{}");
    return entry ? { ...recent, [entry.space]: entry.id } : recent;
  });
  const key = threads[space] || "";
  const [model, pick] = useState(
    () => localStorage.getItem("agent.model") || "",
  );
  const [worldModel, pickWorld] = useState(
    () => localStorage.getItem("agent.worldModel") || "",
  );
  const [nextUrl, preparePage] = useState("");
  const [dialog, show] = useState(""),
    [query, search] = useState(""),
    [collapsed, collapse] = useState(
      () => localStorage.getItem("agent.collapsed") === "1",
    ),
    [open, menu] = useState(false),
    [panel, inspect] = useState<number | null>(null);
  useEffect(() => {
    localStorage.setItem("agent.collapsed", collapsed ? "1" : "0");
  }, [collapsed]);
  const [share, review] = useState<{
    preview: CloudPreview;
    payload: object;
    resume: boolean;
    token: string;
  } | null>(null);
  const [sending, send] = useState(false),
    [error, fail] = useState(""),
    [picking, selecting] = useState(false);
  const [drafts, draft] = useState<Record<string, string>>(() => {
    const prior = JSON.parse(sessionStorage.getItem("agent.drafts") || "{}");
    return entry?.draft
      ? { ...prior, [entry.space + "/"]: entry.draft }
      : prior;
  });
  useEffect(() => {
    if (entry) navigate("/", { replace: true, state: null });
  }, [entry]);
  useEffect(() => {
    sessionStorage.setItem("agent.drafts", JSON.stringify(drafts));
  }, [drafts]);
  const token = space + "/" + key,
    text = drafts[token] || "";
  const [jobs, setJobs] = useState<
    Record<
      string,
      { files: string[]; plan: boolean; sheets?: Record<string, string> }
    >
  >(() => JSON.parse(sessionStorage.getItem("agent.jobs") || "{}"));
  useEffect(() => {
    sessionStorage.setItem("agent.jobs", JSON.stringify(jobs));
  }, [jobs]);
  const job = jobs[token] ?? { files: [], plan: false };
  const planned = job.plan || job.files.length > 0;
  const setJob = (
    files: string[],
    plan = job.plan,
    sheets = job.sheets || {},
  ) =>
    setJobs((previous) => ({
      ...previous,
      [token]: {
        files,
        plan,
        sheets: Object.fromEntries(
          files.filter((p) => sheets[p]).map((p) => [p, sheets[p]]),
        ),
      },
    }));
  const input = useRef<HTMLTextAreaElement>(null),
    scroll = useRef<HTMLDivElement>(null),
    follow = useRef(true);
  const options = useQuery({
    queryKey: ["agent/options"],
    queryFn: () => api<Options>("agent/options"),
    refetchInterval: 15000,
  });
  const o = options.data;
  const checking = options.isPending;
  const loadingMessage = t(
    "正在检测模型和工作区…",
    "Checking models and workspaces…",
  );
  const history = useHistory();
  const thread = useThread(
    key,
    450,
    history.data?.find((item) => item.id === key)?.updated,
  );
  const current = thread.data,
    rows = current?.events || [],
    tools = rows.filter((r) => r.type === "tool");
  const world = space.startsWith("world:"),
    running = busy(current?.status),
    approval = current?.status === "approval";
  const locked = running || approval || sending;
  const controller = useController(o, running, dialog === "controller");
  const preference = world ? worldModel || o?.deepseek || "" : model;
  const selected =
    (running || approval) && current
      ? current.model
      : world && preference === cloudModel
        ? o?.deepseek || ""
        : !world && isPaid(preference)
          ? o?.file_models?.[preference]
            ? preference
            : ""
          : o?.models.includes(preference)
            ? preference
            : o?.models[0] || "";
  const cloud = isPaid(selected);
  const paidFiles = !world && cloud;
  const valid = world
    ? o?.worlds.includes(space.slice(6))
    : !!o?.folders[space];
  const [dismissed, dismissPreview] = useState(false);
  const canPreview =
    !!valid && world && !key && !text && !dismissed && !sending;
  const { data: prompt } = useQuery({
    queryKey: ["agent/world-instruction", space],
    queryFn: () =>
      api<Record<string, string>>(
        "agent/worlds/" + encodeURIComponent(space.slice(6)) + "/instruction",
      ),
    enabled: canPreview,
    retry: false,
  });
  const preview = canPreview && (prompt?.[lang] || prompt?.en);
  function acceptPreview() {
    if (!preview) return;
    change(preview);
    input.current?.focus();
  }
  const label = world
    ? "AppWorld" + (space.slice(6) ? " · " + space.slice(6) : "")
    : o?.folders[space] ||
      current?.label ||
      (space === "project" ? "GAIT" : t("本地文件", "Local files"));
  const all = history.data || [];
  const recent = all.filter((r) =>
    world ? r.workspace === "world" : r.space === space,
  );
  const matches = all.filter((r) => matchesSearch(r, query));
  const reviewPath = key ? "/overview/" + key : "/overview";
  const scheduled = new Set(
    rows.flatMap((r) => r.plan?.steps.map((s) => s.seq) || []),
  );
  const lastUser = [...rows].reverse().find((r) => r.type === "user");
  const replan = !!(
    current?.resume &&
    selected &&
    selected !== current.model &&
    lastUser &&
    !rows.slice(lastUser.seq).some((r) => r.side === "write" || r.file)
  );
  const frozen =
    current?.expired ||
    (!current?.resume &&
      ["unknown", "interrupted"].includes(current?.status || ""));
  function select(id: string, where = space) {
    remember((old) => ({ ...old, [where]: id }));
    review(null);
    switchSpace(where);
    dismissPreview(false);
    show("");
    menu(false);
    inspect(null);
    fail("");
    follow.current = true;
    if (!id && matchMedia("(pointer: fine)").matches)
      requestAnimationFrame(() =>
        input.current?.focus({ preventScroll: true }),
      );
  }
  function changeSpace(where: string) {
    select(threads[where] || "", where);
  }
  function change(s: string) {
    draft((d) => ({ ...d, [token]: s }));
  }
  function pop(name: string) {
    search("");
    show(name);
  }
  useEffect(() => {
    if (current?.status && !busy(current.status))
      void cache.invalidateQueries({ queryKey: ["agent/threads"] });
  }, [current?.status]);
  function setModel(s: string) {
    if (locked) return;
    if (world) pickWorld(s);
    else pick(s);
    localStorage.setItem(world ? "agent.worldModel" : "agent.model", s);
  }
  function update(r: Thread) {
    cache.setQueryData([uri(r.id)], r);
    void history.refetch();
  }
  async function chooseFolder() {
    selecting(true);
    fail("");
    try {
      const result = await api<{ space: string }>("agent/folder", {});
      if (result.space) {
        await options.refetch();
        changeSpace(result.space);
      }
    } catch {
      fail(
        t(
          "无法选择这个目录，请选择具体的项目文件夹。",
          "Could not open this folder. Choose a project directory.",
        ),
      );
    } finally {
      selecting(false);
    }
  }
  async function confirmShare() {
    if (!share || share.token !== token || sending) return;
    send(true);
    fail("");
    follow.current = true;
    try {
      const r = await api<Thread>(
        share.resume ? uri(key) + "/resume" : "agent/turn",
        {
          ...share.payload,
          ticket: share.preview.ticket,
        },
      );
      update(r);
      if (!share.resume) {
        change("");
        setJob([], false);
        if (!key) select(r.id);
      }
    } catch (e) {
      fail(
        (e as Error).message === "409"
          ? t(
              "文件或任务状态已改变，或确认已过期。请重新核对后发送。",
              "Inputs or task state changed, or the review expired. Review again before sending.",
            )
          : t(
              "未能启动云端任务，请检查模型配置与输入文件。",
              "Could not start the cloud task. Check the model and inputs.",
            ),
      );
      if (key) void thread.refetch();
      void options.refetch();
    } finally {
      review(null);
      send(false);
    }
  }
  async function submit() {
    if (
      !text.trim() ||
      sending ||
      approval ||
      !selected ||
      selected === "local-tools" ||
      !valid ||
      frozen ||
      current?.status === "stopping" ||
      current?.status === "applying" ||
      (key && !current)
    )
      return;
    send(true);
    fail("");
    follow.current = true;
    try {
      const payload = {
        space,
        model: selected,
        thread: key,
        message: text.trim(),
        ...(!world && (planned || paidFiles)
          ? {
              plan: true,
              files: job.files,
              ...(Object.keys(job.sheets || {}).length
                ? { sheets: job.sheets }
                : {}),
            }
          : {}),
        request_id: crypto.randomUUID(),
      };
      if (paidFiles) {
        if (running) return;
        const preview = await api<CloudPreview>("agent/cloud-preview", payload);
        review({ preview, payload, resume: false, token });
        return;
      }
      const r = await api<Thread>("agent/turn", payload);
      update(r);
      change("");
      setJob([], false);
      if (!key) select(r.id);
    } catch (e) {
      fail(
        paidFiles && (e as Error).message === "422"
          ? t(
              "文件无法读取或可能包含凭据。本次未发送到云端。",
              "An input is unavailable or may contain credentials. Nothing was sent to the cloud.",
            )
          : cloud && (e as Error).message === "503"
            ? stateName(
                t,
                paidFiles ? "cloud_unavailable" : "deepseek_unavailable",
              )
            : (e as Error).message === "409"
              ? t(
                  "已有任务在执行，或环境已过期。请稍后重试或新建会话。",
                  "A task is active or this environment expired. Retry later or start a new chat.",
                )
              : t(
                  "提交失败。请检查模型连接、工作区和输入内容。",
                  "Request rejected. Check model, workspace and input.",
                ),
      );
      void options.refetch();
    } finally {
      send(false);
    }
  }
  async function control(verb: string) {
    if (sending) return;
    send(true);
    fail("");
    follow.current = true;
    try {
      if (verb === "resume" && current && isPaid(current.model)) {
        const payload = { seq: current.resume };
        const preview = await api<CloudPreview>(
          uri(key) + "/resume-preview",
          payload,
        );
        review({ preview, payload, resume: true, token });
        return;
      }
      update(
        await api<Thread>(uri(key) + "/" + verb, {
          seq:
            (verb === "resume" ? current?.resume : current?.pending.seq) || 0,
        }),
      );
    } catch {
      fail(
        t(
          "操作状态已变化或其他会话正在运行，请重新检查。",
          "State changed or another chat is active. Review and retry.",
        ),
      );
      void thread.refetch();
    } finally {
      send(false);
    }
  }
  useEffect(() => {
    localStorage.setItem("agent.space", space);
    localStorage.setItem("agent.recent", JSON.stringify(threads));
  }, [threads, space]);
  useEffect(() => {
    if (
      !key &&
      (world || entry?.draft) &&
      matchMedia("(pointer: fine)").matches &&
      document.activeElement === document.body
    )
      input.current?.focus({ preventScroll: true });
  }, [key, space, world]);
  useEffect(() => {
    if (input.current) {
      if (preview) {
        input.current.style.height = "";
        return;
      }
      input.current.style.height = "auto";
      input.current.style.height =
        Math.min(input.current.scrollHeight, 200) + "px";
    }
  }, [text, key, space, preview]);
  useEffect(() => {
    if (scroll.current && follow.current)
      scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [rows.length, current?.status, key]);
  useEffect(() => {
    document.title = (current?.title || t("新会话", "New chat")) + " · GAIT";
  }, [current?.title, lang]);
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        menu(false);
        inspect(null);
      }
      if (e.key === "k" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        pop("search");
      }
    };
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  }, []);
  const title = key
    ? current?.title || t("正在加载", "Loading")
    : t("新会话", "New chat");
  const needSetup = !frozen && o && (!valid || !selected);
  const folderBtn = (
    <button onClick={chooseFolder} disabled={picking || !o?.picker}>
      <FolderPlus />
      {picking
        ? t("请选择目录…", "Choose a folder…")
        : t("打开本地文件夹", "Open local folder")}
    </button>
  );
  const composer = (
    <div className="aCompose">
      {!!current?.resume && !frozen && !text.trim() && !job.files.length && (
        <Resume
          model={modelName(current.model) || current.model}
          replan={replan}
          onClick={() => {
            if (replan && lastUser) {
              change(lastUser.text);
              setJob(lastUser.files || [], true, lastUser.sheets);
              input.current?.focus();
            } else void control("resume");
          }}
          disabled={
            sending ||
            running ||
            (!replan &&
              !(isPaid(current.model)
                ? o?.file_models?.[current.model]
                : o?.models.includes(current.model)))
          }
        />
      )}
      {approval && current && (
        <div className="aReview">
          <div className="row">
            <ShieldCheck size={18} />
            <b>
              {current.pending.kind === "python"
                ? t("确认运行代码", "Review Python")
                : current.pending.kind === "browse"
                  ? t("确认读取页面", "Review page access")
                  : current.pending.kind === "organize"
                    ? current.pending.move
                      ? t("确认移动", "Review move")
                      : t("确认复制", "Review copy")
                    : t("确认变更", "Review change")}{" "}
              · {current.pending.path}
            </b>
          </div>
          <ApprovalText pending={current.pending} />
          {current.pending.kind ? (
            <pre className="nativeBody nativeReview">
              {current.pending.diff}
            </pre>
          ) : (
            <FileChange diff={current.pending.diff || ""} />
          )}
          <div className="row justify-end">
            <Button disabled={sending} onClick={() => control("reject")}>
              {t("拒绝", "Reject")}
            </Button>
            <Button
              variant="primary"
              disabled={sending || frozen}
              onClick={() => control("approve")}
            >
              {t("批准这一次", "Approve once")}
            </Button>
          </div>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {frozen && !current?.expired && (
        <Hint>
          {t(
            "请核对上次操作后再继续。",
            "Check the last action before continuing.",
          )}
          <Link className="reviewHint" to={reviewPath}>
            {t("查看复盘", "Review task")} <ArrowUpRight size={14} />
          </Link>
          <button onClick={() => select("")}>{t("新会话", "New chat")}</button>
        </Hint>
      )}
      {current?.expired && (
        <Hint>
          {t(
            "此环境已关闭，会话只读。",
            "This environment closed. The chat is read-only.",
          )}
          <Link className="reviewHint" to={reviewPath}>
            {t("查看复盘", "Review task")} <ArrowUpRight size={14} />
          </Link>
          <button onClick={() => select("")}>{t("新会话", "New chat")}</button>
        </Hint>
      )}
      {thread.isError && key && (
        <Hint>
          {t(
            "无法恢复会话，请新建会话。",
            "Cannot restore this chat. Start a new one.",
          )}
        </Hint>
      )}
      {options.isError && (
        <Hint>
          {t(
            "本地服务不可用，请启动 GAIT。",
            "Local service unavailable. Start GAIT.",
          )}
        </Hint>
      )}
      {needSetup && (
        <Hint>
          {!valid && world && o.worlds.length
            ? t(
                "请选择一个可用的 AppWorld 任务。",
                "Select an available AppWorld task.",
              )
            : !valid && world
              ? t(
                  "AppWorld 未连接。需在独立环境安装 AppWorld、准备 dev 数据，并启用 GAIT_APPWORLD=1。",
                  "AppWorld is offline. Install AppWorld and dev data, then enable GAIT_APPWORLD=1.",
                )
              : !valid
                ? t("请重新选择文件夹。", "Select the folder again.")
                : world && preference === cloudModel
                  ? stateName(t, "deepseek_unavailable")
                  : t(
                      "对话需要可用的模型。也可以直接使用下方的本地工具。",
                      "Select a model for chat, or use the local tools below.",
                    )}
          {!valid && world && o.worlds.length > 0 ? (
            <button onClick={() => pop("world")}>
              {t("选择任务", "Choose task")}
            </button>
          ) : (
            <button onClick={() => options.refetch()}>
              <RefreshCw size={14} />
              {t("重新检测", "Refresh")}
            </button>
          )}
        </Hint>
      )}
      {!frozen && (
        <div className="aBox">
          {paidFiles && !running && !approval && (
            <div className="shareBanner">
              <Cloud size={14} />
              {t(
                "发送前确认范围 · 仅本轮指令和所选文件",
                "Review before sending · Only this instruction and selected files",
              )}
            </div>
          )}
          {!world && (
            <TaskInputs
              files={job.files}
              sheets={job.sheets}
              remove={(name) => setJob(job.files.filter((p) => p !== name))}
            />
          )}
          <div className="aInput">
            <textarea
              aria-describedby={preview ? "world-preview" : undefined}
              aria-label={t("任务指令", "Task instructions")}
              ref={input}
              value={text}
              maxLength={6000}
              readOnly={(paidFiles || selected === "local-tools") && running}
              onChange={(e) => change(e.target.value)}
              rows={1}
              placeholder={
                preview
                  ? ""
                  : approval
                    ? t(
                        "请先确认或拒绝上方操作",
                        "Review the operation above first",
                      )
                    : running && selected === "local-tools"
                      ? t("正在执行本地工具…", "Running a local tool…")
                      : running && paidFiles
                        ? t(
                            "云端任务执行中，可停止后重新核对指令…",
                            "Cloud task running. Stop to review a new instruction…",
                          )
                        : running
                          ? t(
                              "补充要求，将在下一个安全点处理…",
                              "Add instructions for the next safe point…",
                            )
                          : key
                            ? t("继续对话…", "Send a follow-up…")
                            : world
                              ? t(
                                  "描述你希望在 AppWorld 中完成的操作…",
                                  "Describe a task in AppWorld…",
                                )
                              : planned
                                ? t(
                                    "说明要汇总、比较或生成什么…",
                                    "Describe what to analyze, compare or deliver…",
                                  )
                                : t(
                                    "描述任务，或用 + 引用工作区中的文件…",
                                    "Describe a task or use + to reference a workspace file…",
                                  )
              }
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (preview && e.key === "Escape") {
                  dismissPreview(true);
                  return;
                }
                if (
                  preview &&
                  e.key === "Tab" &&
                  !e.shiftKey &&
                  !e.ctrlKey &&
                  !e.metaKey &&
                  !e.altKey
                ) {
                  e.preventDefault();
                  acceptPreview();
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void submit();
                }
              }}
            />
            {preview && (
              <div className="aSuggestion" id="world-preview">
                <span>{preview}</span>
                <button
                  type="button"
                  onClick={acceptPreview}
                  aria-label={t("按 Tab 填入任务", "Press Tab to insert task")}
                >
                  <kbd>Tab</kbd>
                  {t("填入", "Insert")}
                </button>
              </div>
            )}
          </div>
          <div className="between aBar">
            <div className="row">
              <IconBtn
                label={t("添加上下文", "Add context")}
                onClick={() => pop(world ? "space" : "files")}
              >
                <Plus />
              </IconBtn>
              {!world && (
                <button
                  className="taskSwitch localLauncher"
                  aria-label={t("本地工具", "Local tools")}
                  title={t("本地工具", "Local tools")}
                  disabled={!valid || locked}
                  onClick={() => {
                    preparePage("");
                    pop("tools");
                  }}
                >
                  <Wrench />
                  <span>{t("本地工具", "Local tools")}</span>
                </button>
              )}
              {!world && !paidFiles && (
                <button
                  className={"taskSwitch" + (planned ? " isPlanned" : "")}
                  aria-label={t("分步执行", "Plan task")}
                  aria-pressed={planned}
                  title={
                    job.files.length
                      ? t(
                          "已选文件将按计划处理，点击修改选择",
                          "Attached files use a plan. Click to edit selection.",
                        )
                      : t(
                          "先规划，再执行。可检查进度、继续任务和导出报告。",
                          "Plan before acting, resume steps and export reports.",
                        )
                  }
                  onClick={() =>
                    job.files.length ? pop("files") : setJob([], !job.plan)
                  }
                >
                  <ListChecks />
                  <span>{t("分步执行", "Plan task")}</span>
                </button>
              )}
              <button
                className="aPermission"
                aria-label={t("写入前确认", "Ask before writes")}
                title={t("工具权限", "Tool permissions")}
                onClick={() => pop("permissions")}
              >
                <ShieldCheck />
                <span>{t("写入前确认", "Ask before writes")}</span>
                <ChevronDown />
              </button>
            </div>
            <div className="row">
              <button
                className="aModel"
                disabled={locked}
                onClick={() => pop("models")}
              >
                <span>
                  {modelName(selected) ||
                    (checking
                      ? t("检测中…", "Checking…")
                      : t("选择模型", "Model"))}
                </span>
                <ChevronDown />
              </button>
              {running &&
              (paidFiles || selected === "local-tools" || !text.trim()) ? (
                <button
                  className="aSend stop"
                  disabled={sending || current?.status !== "running"}
                  aria-label={t("停止", "Stop")}
                  onClick={() => control("stop")}
                >
                  <Square size={14} fill="currentColor" />
                </button>
              ) : (
                <button
                  className="aSend"
                  aria-label={t("发送", "Send")}
                  onClick={submit}
                  disabled={
                    !text.trim() ||
                    sending ||
                    !selected ||
                    !valid ||
                    approval ||
                    frozen ||
                    ["stopping", "applying"].includes(current?.status || "")
                  }
                >
                  {sending ? (
                    <LoaderCircle className="animate-spin" />
                  ) : (
                    <ArrowUp />
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {!frozen && (
        <div className="aMeta between">
          <button onClick={() => pop("space")}>
            {world ? <Globe2 /> : <FolderOpen />}
            {label}
            <ChevronDown />
          </button>
          {checking ? (
            <span role="status">
              <LoaderCircle size={14} className="animate-spin" />
              {t("正在检测…", "Connecting…")}
            </span>
          ) : cloud && valid ? (
            <button
              className="aCloud"
              onClick={() => pop("models")}
              title={
                paidFiles
                  ? t(
                      "每次发送前可核对共享范围，按使用量计费。",
                      "Review shared inputs before each paid task.",
                    )
                  : t(
                      "发送后，当前任务和虚拟应用的工具结果会发给 DeepSeek，按用量计费。",
                      "Sends your task and virtual app results to DeepSeek. Usage charges apply.",
                    )
              }
            >
              <Cloud />
              {t("云端 · 按量计费", "Cloud · Paid")}
            </button>
          ) : (
            <span>
              <i className={"dot " + (selected && valid ? "valid" : "")} />
              {selected && valid
                ? selected === "local-tools"
                  ? t("工具执行中 · 不调用模型", "Local tools · No model")
                  : t("本地推理", "Local inference")
                : t("未连接", "Offline")}
            </span>
          )}
        </div>
      )}
    </div>
  );
  return (
    <div
      className={
        "agent " +
        (collapsed ? "aCollapse " : "") +
        (open ? "aOpen " : "") +
        (panel !== null ? "aInspect" : "")
      }
    >
      {open && <div className="aShade" onClick={() => menu(false)} />}
      <div className="aSide">
        <div className="between aBrand">
          <div className="row">
            <img src="/logo.svg" alt="" />
            GAIT
          </div>
          <IconBtn
            label={t("收起侧栏", "Hide sidebar")}
            onClick={() => {
              if (open) menu(false);
              else collapse(true);
            }}
          >
            <PanelLeft />
          </IconBtn>
        </div>
        <button
          className="aNav new"
          onClick={() => {
            select("");
            input.current?.focus();
          }}
        >
          <SquarePen />
          {t("新会话", "New chat")}
        </button>
        <button className="aNav" onClick={() => pop("search")}>
          <Search />
          {t("搜索会话", "Search chats")}
          <kbd>Ctrl K</kbd>
        </button>
        <div className="aGroup">
          <div className="between">
            <span>{t("工作区", "Workspaces")}</span>
            <IconBtn
              label={t("管理工作区", "Manage workspaces")}
              onClick={() => pop("space")}
            >
              <Plus />
            </IconBtn>
          </div>
          {Object.entries(o?.folders || { project: "GAIT" }).map(([s, v]) => (
            <button
              className={"aNav " + (space === s ? "isActive" : "")}
              key={s}
              onClick={() => changeSpace(s)}
            >
              <Folder />
              {v}
              {space === s && <Check />}
            </button>
          ))}
          <button
            className={"aNav " + (world ? "isActive" : "")}
            onClick={() =>
              !o || o.worlds.length ? pop("world") : changeSpace("world:")
            }
          >
            <Globe2 /> <span>AppWorld</span>
            {o?.worlds.length ? (
              <small className="aTotal">{o.worlds.length}</small>
            ) : (
              world && <Check />
            )}
          </button>
        </div>
        <div className="aGroup aRecent">
          <div>{t("最近会话", "Recent chats")}</div>
          {!recent.length && <p>{t("暂无会话", "No chats yet")}</p>}
          {recent.slice(0, 15).map((r) => (
            <button
              key={r.id}
              className={"aNav " + (key === r.id ? "activeChat" : "")}
              onClick={() => select(r.id, r.space)}
              title={r.title}
            >
              {busy(r.status) ? (
                <LoaderCircle className="animate-spin" />
              ) : r.status === "approval" ? (
                <ShieldCheck />
              ) : hasIssue(r) ? (
                <CircleAlert className="aIssue" />
              ) : (
                <MessageSquare />
              )}
              <span className="recentTitle">
                <span>{r.title}</span>
                <small>
                  {r.label} · {modelName(r.model)}
                </small>
              </span>
            </button>
          ))}
        </div>
        <div className="aBottom">
          <Link className="aNav" to={reviewPath}>
            <History />
            {t("任务复盘", "Task review")}
            <ChevronRight />
          </Link>
          <button className="aNav" onClick={() => pop("models")}>
            <Settings2 />
            {t("模型设置", "Model settings")}
          </button>
        </div>
      </div>
      <div className="aMain">
        <div className="aTop between">
          <div className="row">
            <IconBtn
              label={t("导航", "Menu")}
              className="aMenu"
              onClick={() => {
                collapse(false);
                menu(window.innerWidth <= 900);
              }}
            >
              <Menu />
            </IconBtn>
            <button className="aCrumb" onClick={() => pop("space")}>
              {world ? <Globe2 /> : <Folder />}
              {label}
            </button>
            <span>/</span>
            <strong>{title}</strong>
          </div>
          <div className="row">
            {o && (
              <ControllerBadge
                info={controller.info}
                open={() => pop("controller")}
              />
            )}
            {key && (
              <Link
                to={reviewPath}
                className="openReview"
                aria-label={t("任务复盘", "Task review")}
                title={t("任务复盘", "Task review")}
              >
                <History size={17} />
                <span>{t("复盘", "Review")}</span>
              </Link>
            )}
            <DisplayControls
              onLanguage={() => {
                if (preview && matchMedia("(pointer: fine)").matches)
                  input.current?.focus();
              }}
            />
            <IconBtn
              label={t("执行检查器", "Inspector")}
              onClick={() => inspect(panel === null ? 0 : null)}
            >
              <PanelRight />
            </IconBtn>
          </div>
        </div>
        {!key ? (
          <div className="aWelcome">
            <div>
              <Orb />
              <h1>
                {world
                  ? t(
                      "想在 AppWorld 里做什么？",
                      "What should we do in AppWorld?",
                    )
                  : t("今天想完成什么任务？", "What would you like to do?")}
              </h1>
              {composer}
            </div>
          </div>
        ) : (
          <>
            <div
              className="aStream"
              ref={scroll}
              onScroll={(e) => {
                const el = e.currentTarget;
                follow.current =
                  el.scrollHeight - el.scrollTop - el.clientHeight < 100;
              }}
            >
              <div>
                {rows.map((r) =>
                  r.type === "user" ? (
                    <Fragment key={r.seq}>
                      <div className="aUser">
                        <TaskInputs files={r.files || []} sheets={r.sheets} />
                        {r.text}
                      </div>
                      {r.plan &&
                        (!r.tool ||
                          r.plan.steps.length > 0 ||
                          r.plan.error) && (
                          <TaskPlan
                            plan={r.plan}
                            active={running && lastUser?.seq === r.seq}
                            inspect={inspect}
                          />
                        )}
                    </Fragment>
                  ) : r.type === "answer" ? (
                    <Fragment key={r.seq}>
                      <Answer row={r} fallback={current?.model} />
                      <ReportLink
                        thread={key}
                        rows={rows}
                        answer={r}
                        reuse={
                          world || locked || frozen || job.files.length
                            ? undefined
                            : (files, sheets) => {
                                setJob(files, job.plan, sheets);
                                input.current?.focus();
                              }
                        }
                      />
                    </Fragment>
                  ) : r.type === "tool" ? (
                    <Fragment key={r.seq}>
                      {(!scheduled.has(r.seq) ||
                        r.state === "failed" ||
                        r.state === "invalidated" ||
                        "decision" in r) && (
                        <Action row={r} inspect={() => inspect(r.seq)} />
                      )}
                      <Evidence
                        row={r}
                        thread={key}
                        openPage={
                          locked || world
                            ? undefined
                            : (url) => {
                                preparePage(url);
                                pop("tools");
                              }
                        }
                      />
                    </Fragment>
                  ) : (
                    <Hint key={r.seq}>
                      {r.text === "interrupted" && current?.resume
                        ? t(
                            "上次读取被中断，检查点已保留。",
                            "Reading was interrupted. Your checkpoint was kept.",
                          )
                        : stateName(t, r.text)}
                    </Hint>
                  ),
                )}
                {running && (
                  <div className="aThinking">
                    <LoaderCircle className="animate-spin" size={16} />
                    {current && progressText(t, current)}
                  </div>
                )}
              </div>
            </div>
            {composer}
          </>
        )}
      </div>
      {panel !== null && (
        <Proof rows={tools} selected={panel} close={() => inspect(null)} />
      )}
      {share && share.token === token && (
        <CloudReview
          review={share.preview}
          busy={sending}
          resuming={share.resume}
          attach={(name) => {
            setJob([...job.files, name]);
            review(null);
            requestAnimationFrame(() => input.current?.focus());
          }}
          close={() => review(null)}
          chooseFiles={() => {
            review(null);
            pop("files");
          }}
          confirm={() => void confirmShare()}
        />
      )}
      {dialog && (
        <Modal
          className={
            dialog === "tools"
              ? "localDialog"
              : dialog === "files"
                ? "fileDialog"
                : ["space", "world"].includes(dialog)
                  ? "spaceDialog"
                  : undefined
          }
          title={
            (
              {
                search: t("搜索会话", "Search chats"),
                world: t("选择 AppWorld 任务", "Choose an AppWorld task"),
                space: t("切换工作区", "Switch workspace"),
                models: t("执行模型", "Execution model"),
                controller: t("执行粒度控制器", "Execution controller"),
                files: t("本地文件", "Local files"),
                tools: t("本地工具", "Local tools"),
                permissions: t("工具权限", "Tool permissions"),
              } as Record<string, string>
            )[dialog]
          }
          close={() => show("")}
        >
          {dialog === "controller" && (
            <ControllerPanel
              controller={controller}
              locked={running || sending}
              rows={tools}
            />
          )}
          {dialog === "search" && (
            <>
              <input
                className="aSearch"
                autoFocus
                value={query}
                placeholder={t(
                  "搜索全部会话、环境或模型…",
                  "Search all chats, environments or models…",
                )}
                onChange={(e) => search(e.target.value)}
              />
              <div className="aChoices">
                {matches.map((r) => (
                  <button key={r.id} onClick={() => select(r.id, r.space)}>
                    {r.workspace === "world" ? <Globe2 /> : <MessageSquare />}
                    <span>
                      {r.title}
                      <small className="block">
                        {spaceName(r)} · {modelName(r.model)}
                      </small>
                    </span>
                  </button>
                ))}
                {!matches.length && (
                  <p>{t("没有匹配的会话", "No matching chats")}</p>
                )}
              </div>
            </>
          )}
          {dialog === "tools" && !world && (
            <LocalTools
              initialUrl={nextUrl}
              space={space}
              attached={job.files}
              sheets={job.sheets || {}}
              ready={(thread) => {
                update(thread);
                select(thread.id);
              }}
            />
          )}
          {dialog === "files" && (
            <Files
              space={space}
              attached={job.files}
              sheets={job.sheets || {}}
              attach={(files, sheets) => {
                setJob(files, job.plan, sheets);
                show("");
                requestAnimationFrame(() => input.current?.focus());
              }}
              choose={(s) => {
                change(text + " @" + s + " ");
                show("");
                setTimeout(() => input.current?.focus(), 20);
              }}
            />
          )}
          {["models", "space", "world"].includes(dialog) && !o && (
            <div role="status" className="aConnecting">
              {checking ? (
                <>
                  <LoaderCircle className="animate-spin" size={17} />
                  {loadingMessage}
                </>
              ) : (
                <>
                  <span>
                    {t("暂时无法读取本机配置", "Local settings unavailable")}
                  </span>
                  <button onClick={() => options.refetch()}>
                    {t("重新检测", "Refresh")}
                  </button>
                </>
              )}
            </div>
          )}
          {o && (dialog === "space" || dialog === "world") && (
            <SpacePicker
              space={space}
              options={o}
              onlyWorld={dialog === "world"}
              choose={(where) =>
                where.startsWith("world:")
                  ? select("", where)
                  : changeSpace(where)
              }
              folderBtn={folderBtn}
            />
          )}
          {o && dialog === "models" && (
            <div className="aChoices">
              <p>
                {world
                  ? t(
                      "选择 DeepSeek 后，发送任务会按量计费。当前指令、云端对话上下文和虚拟应用工具结果会发送给 DeepSeek。本地文件的云端请求需要另外确认。",
                      "DeepSeek bills by usage. Your instructions, cloud conversation context and virtual app results go to DeepSeek. Cloud requests for local files require separate confirmation.",
                    )
                  : t(
                      "本地模型在设备上运行。选择云端模型后，每轮先核对指令和所选文件。",
                      "Ollama runs locally. With a cloud model, review the instruction and selected files before each turn.",
                    )}
              </p>
              <button className="gEntry" onClick={() => pop("controller")}>
                <Layers3 size={16} />
                {t("GAIT 7B · 查看本地控制器", "GAIT 7B · Local controller")}
                <ChevronRight size={15} />
              </button>
              {world && (
                <>
                  <button
                    className="aCloud"
                    disabled={locked || !o?.deepseek}
                    onClick={() => {
                      setModel(cloudModel);
                      show("");
                    }}
                  >
                    <Cloud />
                    DeepSeek Flash{" "}
                    <small>
                      {o?.deepseek
                        ? t("云端 · 按量计费", "Cloud · Paid")
                        : t("未配置", "Not configured")}
                    </small>
                    {cloud && <Check />}
                  </button>
                  <hr />
                </>
              )}
              {!world && o?.file_models && (
                <FileModels
                  available={o.file_models}
                  disabled={locked}
                  selected={selected}
                  choose={(m) => {
                    setModel(m);
                    show("");
                  }}
                />
              )}
              {o?.models.map((m) => (
                <button
                  key={m}
                  disabled={locked}
                  onClick={() => {
                    setModel(m);
                    show("");
                  }}
                >
                  <Braces />
                  {m}
                  {selected === m && <Check />}
                </button>
              ))}
              <button onClick={() => options.refetch()}>
                <RefreshCw />
                {t("重新检测", "Refresh")}
              </button>
            </div>
          )}
          {dialog === "permissions" && (
            <div className="space-y-3">
              <p>
                {world
                  ? t(
                      "仅允许当前虚拟环境中的应用。每个写操作都需要确认。",
                      "Only apps in the current virtual environment are accessible. Writes require review.",
                    )
                  : t(
                      "可在所选目录检索文本、Word 和 PDF，分析 CSV 与 Excel。运行隔离 Python 和读取网页需逐次确认。所有文件变更都要先批准。",
                      "Search text, Word and PDF in this workspace and analyze Excel and CSV. Isolated Python and page reads require approval each time. File changes always require approval.",
                    )}
              </p>
              <p className="muted">
                {t(
                  "会话和执行摘要保存在本地数据库。请勿输入密钥或密码。",
                  "Chats and tool results are stored locally. Do not enter secrets or passwords.",
                )}
              </p>
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
