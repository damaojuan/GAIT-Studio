import { useEffect, useState, useRef, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "react-router-dom";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import {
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
import { Button, Modal, IconBtn, DisplayControls } from "./ui";
import "./agent.css";
import SpacePicker from "./SpacePicker";
import Files, { Frequencies } from "./Files";
import { frequencies } from "./results";
import ResultTable from "./ResultTable";
import { guidance } from "./reviewData";
import {
  busy,
  cloudModel,
  modelName,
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
            {model === cloudModel && calls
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
                : toolName(t, row)}
            </b>
            <span>{target(row)}</span>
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
          open={
            selected === r.seq || (selected === 0 && rows.at(-1)?.seq === r.seq)
          }
        >
          <summary>
            <span className={"dot " + r.state} /> #{r.seq} {toolName(t, r)}
          </summary>
          <p>
            {new Date(r.at).toLocaleTimeString()} ·{" "}
            {stateName(t, r.state || "")}
          </p>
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
  const preference = world ? worldModel || o?.deepseek || "" : model;
  const selected =
    (running || approval) && current
      ? current.model
      : world && preference === cloudModel
        ? o?.deepseek || ""
        : o?.models.includes(preference)
          ? preference
          : o?.models[0] || "";
  const cloud = selected === cloudModel;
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
  const frozen =
    current?.expired ||
    ["unknown", "interrupted"].includes(current?.status || "");
  function select(id: string, where = space) {
    remember((old) => ({ ...old, [where]: id }));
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
  async function submit() {
    if (
      !text.trim() ||
      sending ||
      approval ||
      !selected ||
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
      const r = await api<Thread>("agent/turn", {
        space,
        model: selected,
        thread: key,
        message: text.trim(),
        request_id: crypto.randomUUID(),
      });
      update(r);
      change("");
      if (!key) select(r.id);
    } catch (e) {
      fail(
        cloud && (e as Error).message === "503"
          ? stateName(t, "deepseek_unavailable")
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
      update(
        await api<Thread>(uri(key) + "/" + verb, {
          seq: current?.pending.seq || 0,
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
      {approval && current && (
        <div className="aReview">
          <div className="row">
            <ShieldCheck size={18} />
            <b>
              {t("确认变更", "Review change")} · {current.pending.path}
            </b>
          </div>
          <FileChange diff={current.pending.diff || ""} />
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
                      "未检测到本地对话模型。请启动 Ollama 并加载模型。",
                      "No local chat model detected. Start Ollama with an installed model.",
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
          <div className="aInput">
            <textarea
              aria-describedby={preview ? "world-preview" : undefined}
              aria-label={t("任务指令", "Task instructions")}
              ref={input}
              value={text}
              maxLength={6000}
              onChange={(e) => change(e.target.value)}
              rows={1}
              placeholder={
                preview
                  ? ""
                  : approval
                    ? t("请先处理上方变更", "Review the change above first")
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
              <button
                className="aPermission"
                onClick={() => pop("permissions")}
              >
                <ShieldCheck />
                {t("写入前确认", "Ask before writes")}
                <ChevronDown />
              </button>
            </div>
            <div className="row">
              <button
                className="aModel"
                disabled={locked}
                onClick={() => pop("models")}
              >
                {modelName(selected) ||
                  (checking
                    ? t("检测中…", "Checking…")
                    : t("选择模型", "Model"))}
                <ChevronDown />
              </button>
              {running && !text.trim() ? (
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
              title={t(
                "发送后，当前任务和虚拟应用的工具结果会发给 DeepSeek，按用量计费。",
                "Sends your task and virtual app results to DeepSeek. Usage charges apply.",
              )}
            >
              <Cloud />
              {t("云端 · 按量计费", "Cloud · Paid")}
            </button>
          ) : (
            <span>
              <i className={"dot " + (selected && valid ? "valid" : "")} />
              {selected && valid
                ? t("本地推理", "Local inference")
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
                    <div key={r.seq} className="aUser">
                      {r.text}
                    </div>
                  ) : r.type === "answer" ? (
                    <Answer key={r.seq} row={r} fallback={current?.model} />
                  ) : r.type === "tool" ? (
                    <Action
                      key={r.seq}
                      row={r}
                      inspect={() => inspect(r.seq)}
                    />
                  ) : (
                    <Hint key={r.seq}>{stateName(t, r.text)}</Hint>
                  ),
                )}
                {running && (
                  <div className="aThinking">
                    <LoaderCircle className="animate-spin" size={16} />
                    {current?.status === "running"
                      ? cloud
                        ? t(
                            `DeepSeek 处理中 · 已返回 ${current.calls || 0} 次`,
                            `DeepSeek working · ${current.calls || 0} responses`,
                          )
                        : t("正在处理…", "Working…")
                      : stateName(t, current?.status || "")}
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
      {dialog && (
        <Modal
          className={
            dialog === "files"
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
                files: t("本地文件", "Local files"),
                permissions: t("工具权限", "Tool permissions"),
              } as Record<string, string>
            )[dialog]
          }
          close={() => show("")}
        >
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
          {dialog === "files" && (
            <Files
              space={space}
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
                      "选择 DeepSeek 后，发送任务会按量计费。当前指令、云端对话上下文和虚拟应用工具结果会发送给 DeepSeek。本地文件工作区独立使用 Ollama。",
                      "DeepSeek bills by usage. Your instructions, cloud conversation context and virtual app results go to DeepSeek. Local file workspaces stay on Ollama.",
                    )
                  : t(
                      "本地文件工作区使用 Ollama。切换到 AppWorld 可选择 DeepSeek。",
                      "File workspaces use Ollama. Switch to AppWorld to select DeepSeek.",
                    )}
              </p>
              <p>
                <Layers3 size={16} className="inline" />{" "}
                {t(
                  "每次写入都要先确认。你可以在执行检查器里核对工具参数和结果。",
                  "Review each write before it runs. Open the inspector to check tool inputs and results.",
                )}
              </p>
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
                      "可列出目录、检索和读取文本、统计 CSV、检查 Python 语法。所有文件变更都要先批准。",
                      "List, read and search text files, summarize CSV and check Python syntax. File changes always require approval.",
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
