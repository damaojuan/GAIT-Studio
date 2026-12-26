import { useEffect, useMemo, useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  ArrowLeft,
  ArrowUpRight,
  Blocks,
  ChartNoAxesColumn,
  Check,
  ChevronDown,
  CircleAlert,
  Clock3,
  CopyPlus,
  Download,
  Folder,
  GitCompareArrows,
  Globe2,
  Layers3,
  MessagesSquare,
  Search,
  SquarePen,
  Workflow,
  X,
  type LucideIcon,
} from "lucide-react";
import { useText, settings, num } from "./core";
import { Button, IconBtn, Pending, Modal } from "./ui";
import {
  busy,
  hasIssue,
  modelName,
  matchesSearch,
  savedDraft,
  spaceName,
  shortStatus,
  stateName,
  target,
  toolName,
  useHistory,
  useThread,
  type Summary,
  type Thread,
  type Row,
  type AgentEntry,
} from "./agentData";
import {
  guidance,
  instructions,
  peers,
  problem,
  reviewText,
  sameTask,
  toolsFor,
  turnAt,
} from "./reviewData";
import { downloadFile } from "./results";
import ResultTable from "./ResultTable";
import "./review.css";

function Status({ r }: { r: Summary }) {
  const t = useText();
  const style =
    r.status === "approval"
      ? "pending"
      : busy(r.status)
        ? "live"
        : hasIssue(r)
          ? "problem"
          : r.status === "done"
            ? "reply"
            : "";
  return (
    <span className={"rStatus " + style}>
      <i />
      {shortStatus(t, r)}
    </span>
  );
}

function Stamp({ date, compact = false }: { date: string; compact?: boolean }) {
  const { lang } = settings();
  const value = new Date(date);
  return (
    <time dateTime={date}>
      {Number.isNaN(value.getTime())
        ? "—"
        : value.toLocaleString(lang === "zh" ? "zh-CN" : "en-GB", {
            year: compact ? undefined : "numeric",
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
          })}
    </time>
  );
}

function Metrics({ r }: { r: Thread }) {
  const t = useText(),
    tools = toolsFor(r);
  const cells: [LucideIcon, string, string][] = [
    [Workflow, t("工具步骤", "Tool steps"), String(tools.length)],
    [
      Layers3,
      t("已完成写入", "Verified writes"),
      String(
        tools.filter((e) => e.side === "write" && e.state === "valid").length,
      ),
    ],
    [Blocks, t("主模型调用", "Planner calls"), r.calls ? num(r.calls) : "—"],
    [ChartNoAxesColumn, "Tokens", r.tokens ? num(r.tokens) : "—"],
  ];
  return (
    <>
      <dl className="rMetrics">
        {cells.map(([Icon, label, value]) => (
          <div key={label}>
            <dt>
              <Icon size={15} />
              {label}
            </dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {tools.some((row) => row.decision) && (
        <div className="gRecap">
          <Layers3 size={14} /> GAIT 7B · {t("实际推理", "Decisions")}{" "}
          {
            tools
              .flatMap((row) => [row.prior_decision, row.decision])
              .filter((d) => d?.source === "controller").length
          }
          {tools.some((row) => row.decision?.source === "fallback") && (
            <strong>{t("有规则回退", "Fallback used")}</strong>
          )}
        </div>
      )}
    </>
  );
}

function Step({ row, id }: { row: Row; id: string }) {
  const t = useText(),
    issue = problem(row),
    d = row.decision;
  return (
    <details
      id={"event-" + id + "-" + row.seq}
      className={
        "rStep" +
        (issue ? " rFailed" : row.state === "valid" ? "" : " rPending")
      }
    >
      <summary>
        <i>
          {issue ? (
            <CircleAlert size={15} />
          ) : row.state === "valid" ? (
            <Check size={14} />
          ) : (
            <Clock3 size={14} />
          )}
        </i>
        <div>
          <div className="rStepTitle">
            <strong>{toolName(t, row)}</strong>
            <code>{target(row)}</code>
          </div>
          {d && (
            <p className="rDecision">
              <Layers3 size={13} /> {t(d.category)} → {t(d.action)} ·{" "}
              {d.source === "controller"
                ? "GAIT 7B"
                : d.source === "rules"
                  ? t("规则", "Rules")
                  : t("规则接管", "Fallback")}
            </p>
          )}
        </div>
        <span>
          {row.state === "rejected"
            ? t("已拒绝", "Rejected")
            : row.state === "approval"
              ? t("待批准", "Pending")
              : issue && row.state !== "failed"
                ? t(row.state!)
                : stateName(t, row.state || "")}
        </span>
        <ChevronDown size={15} />
      </summary>
      <div className="rStepBody">
        {row.reused && (
          <small>
            {t("复用操作", "Reused action")} #{row.reused}
          </small>
        )}
        <pre>{JSON.stringify(row.args, null, 2)}</pre>
        {row.text && <pre>{row.text}</pre>}
      </div>
    </details>
  );
}

function Evidence({ r, compact = false }: { r: Thread; compact?: boolean }) {
  const t = useText(),
    tools = toolsFor(r);
  const lastUser = instructions(r).at(-1);
  const last = r.events
    .filter((e) => e.type === "answer" && e.seq > (lastUser?.seq || 0))
    .at(-1);
  const issue = tools.filter(problem).at(-1);
  const lastResult = tools
    .filter(
      (e) =>
        e.args?.action === "collect" &&
        e.state === "valid" &&
        e.seq > (lastUser?.seq || 0),
    )
    .at(-1);
  return (
    <>
      <Metrics r={r} />
      {issue && (
        <a
          className="rProblem"
          href={"#event-" + r.id + "-" + issue.seq}
          onClick={(e) => {
            e.preventDefault();
            const step = document.getElementById(
              "event-" + r.id + "-" + issue.seq,
            ) as HTMLDetailsElement | null;
            if (step) {
              step.open = true;
              step.scrollIntoView({ block: "center" });
              step.querySelector("summary")?.focus({ preventScroll: true });
            }
          }}
        >
          <CircleAlert size={17} />
          <div>
            <strong>
              {t("异常事件", "Issue at event")} #{issue.seq} ·{" "}
              {target(issue) || toolName(t, issue)}
            </strong>
            <p>{guidance(t, issue)}</p>
            <span>
              {t("查看工具返回", "Inspect tool response")}{" "}
              <ChevronDown size={13} />
            </span>
          </div>
        </a>
      )}
      {last ? (
        <div className="rAnswer">
          <h3>{t("模型回答", "Model response")}</h3>
          <p>{last.text}</p>
        </div>
      ) : (
        <p className="rNotice">{stateName(t, r.status)}</p>
      )}
      {lastResult && !compact && <ResultTable row={lastResult} expanded />}
      {!!tools.length && (
        <div className="rTrace">
          <h3>
            {t("执行过程", "Execution")}
            <small>{tools.length}</small>
          </h3>
          {tools.map((e) => (
            <Step row={e} key={e.seq} id={r.id} />
          ))}
        </div>
      )}
    </>
  );
}

function ExportReview({ records }: { records: Thread[] }) {
  const t = useText();
  const [exporting, exportReview] = useState(false);
  const label =
    records.length > 1
      ? t("导出对比", "Export comparison")
      : t("导出复盘", "Export review");
  return (
    <>
      <IconBtn label={label} onClick={() => exportReview(true)}>
        <Download />
      </IconBtn>
      {exporting && (
        <Modal title={label} close={() => exportReview(false)}>
          <p>
            {t(
              "文本文件包含所选会话的全部指令、回答、工具状态、接口名和 GAIT 决策。省略具体参数、工具原始返回和审批内容。分享前请检查私人信息。",
              "The text file includes all prompts, answers, tool statuses, API names and GAIT decisions in the selected chats. It omits tool arguments, raw outputs and approval details. Check for private information before sharing.",
            )}
          </p>
          <div className="row justify-end">
            <Button onClick={() => exportReview(false)}>
              {t("取消", "Cancel")}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                downloadFile(
                  "GAIT-" +
                    records.map((x) => x.id.slice(0, 8)).join("-vs-") +
                    ".txt",
                  records
                    .map((item) => reviewText(t, item))
                    .join("\r\n────────────\r\n"),
                  "text/plain;charset=utf-8",
                );
                exportReview(false);
              }}
            >
              <Download />
              {t("下载文本", "Download text")}
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}

function Comparison({
  r,
  others,
  peer,
  choose,
}: {
  r: Thread;
  others: Summary[];
  peer: Summary;
  choose: (id: string) => void;
}) {
  const t = useText();
  const query = useThread(peer.id, 1500, peer.updated);
  return (
    <div className="rPair">
      <div className="between wrap">
        <button className="backCase" onClick={() => choose("")}>
          <ArrowLeft size={15} />
          {t("单次复盘", "Single review")}
        </button>
        <div className="row">
          {others.length > 1 && (
            <select
              value={peer.id}
              onChange={(e) => choose(e.target.value)}
              aria-label={t("对比会话", "Compare with")}
            >
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {modelName(o.model)} · {new Date(o.updated).toLocaleString()}
                </option>
              ))}
            </select>
          )}
          {query.data && sameTask(r, query.data) && (
            <ExportReview records={[r, query.data]} />
          )}
        </div>
      </div>
      <h2>{instructions(r)[0]?.text}</h2>
      <p className="muted">
        {t(
          "对比同一工作区、同一指令的两次执行，查看工具步骤和结果的差异。",
          "Compare the steps and outcomes of two runs with the same workspace and prompt.",
        )}
      </p>
      {!query.data ? (
        <Pending error={query.isError} />
      ) : !sameTask(r, query.data) ? (
        <p>
          {t(
            "该会话已更新，无法继续比较。",
            "This conversation changed and can no longer be compared.",
          )}
        </p>
      ) : (
        <div className="rSplit">
          {[r, query.data].map((item) => (
            <section className="rAttempt" key={item.id}>
              <div className="between wrap">
                <strong>{modelName(item.model)}</strong>
                <Status r={item} />
              </div>
              <small>
                <Stamp date={item.updated} />
              </small>
              <Evidence r={item} compact />
              <Link
                className="backCase"
                to={"/"}
                state={{ agentEntry: { space: item.space, id: item.id } }}
              >
                {t("打开会话", "Open chat")}
                <ArrowUpRight size={15} />
              </Link>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function Detail({ r, all }: { r: Thread; all: Summary[] }) {
  const t = useText(),
    go = useNavigate();
  const [draft, confirm] = useState("");
  const other = peers(r, all);
  const [params] = useSearchParams();
  const requested = params.get("compare");
  // Resolve links through the same workspace and instruction checks as the picker.
  const peer = other.find((x) => x.id === requested);
  const compare = (id: string) =>
    go("/overview/" + r.id + (id ? "?compare=" + encodeURIComponent(id) : ""), {
      replace: !!requested,
    });
  const [instruction, choose] = useState<number>();
  const prompts = instructions(r);
  const selected = turnAt(r, instruction);
  const prompt = instructions(selected)[0];
  const open = (entry: AgentEntry) => go("/", { state: { agentEntry: entry } });
  const reuse = (text: string) => {
    const prior = savedDraft(r.space);
    if (prior && prior !== text) confirm(text);
    else open({ space: r.space, id: "", draft: text });
  };
  const frozen = busy(r.status) || r.status === "approval";
  return (
    <article className="rDetail">
      <div className="rDetailTop between wrap">
        <div className="row rContext">
          {r.workspace === "world" ? (
            <Globe2 size={16} />
          ) : (
            <Folder size={16} />
          )}
          <span>{spaceName(r)}</span>
        </div>
        <div className="row">
          {other.length > 0 && !peer && (
            <Button onClick={() => compare(other[0].id)}>
              <GitCompareArrows />
              {t("对比执行", "Compare runs")}
            </Button>
          )}
          {!peer && <ExportReview records={[r]} />}
        </div>
      </div>
      {!!requested && !peer && (
        <p role="status" className="rNotice">
          {t(
            "这组对比已不可用，当前仅展示原会话。",
            "This comparison is unavailable. Showing the original chat.",
          )}
        </p>
      )}
      {peer ? (
        <Comparison r={r} others={other} peer={peer} choose={compare} />
      ) : (
        <>
          {prompts.length > 1 && (
            <label className="rTurns">
              {t("指令", "Instruction")}
              <select
                aria-label={t("切换指令", "Select instruction")}
                value={prompt?.seq}
                onChange={(e) => choose(Number(e.target.value))}
              >
                {prompts.map((item, i) => (
                  <option key={item.seq} value={item.seq}>
                    {i + 1} / {prompts.length} · {item.text.slice(0, 60)}
                    {item.text.length > 60 ? "…" : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
          <h2>{prompt?.text || r.title}</h2>
          <div className="rRunInfo">
            <Status r={selected} />
            <span>{modelName(selected.model)}</span>
            <Stamp date={selected.updated} />
          </div>
          <div className="row rActions wrap">
            <Button
              variant="primary"
              onClick={() => open({ space: r.space, id: r.id })}
            >
              {r.status === "approval"
                ? t("查看待批准操作", "Review pending action")
                : t("打开会话", "Open chat")}
              <ArrowUpRight />
            </Button>
            {prompt && !frozen && (
              <Button onClick={() => reuse(prompt.text)}>
                <CopyPlus />
                {t("复用指令", "Reuse prompt")}
              </Button>
            )}
          </div>
          <Evidence key={prompt?.seq} r={selected} />
        </>
      )}
      {draft && (
        <Modal
          title={t("保留现有草稿？", "Keep the current draft?")}
          close={() => confirm("")}
        >
          <p>
            {t(
              "这个工作区已有未发送的草稿。替换后可以编辑新指令，不会自动发送。",
              "This workspace has an unsent draft. Replacing it only fills the composer.",
            )}
          </p>
          <div className="row justify-end">
            <Button onClick={() => confirm("")}>
              {t("保留草稿", "Keep draft")}
            </Button>
            <Button
              variant="primary"
              onClick={() => open({ space: r.space, id: "", draft })}
            >
              {t("替换草稿", "Replace draft")}
            </Button>
          </div>
        </Modal>
      )}
    </article>
  );
}

export default function Review() {
  const t = useText(),
    { id } = useParams(),
    history = useHistory(),
    go = useNavigate();
  const [filter, setFilter] = useState("all"),
    [search, setSearch] = useState("");
  const all = history.data || [];
  const paired = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of all)
      if (r.match && !busy(r.status) && r.status !== "approval")
        counts.set(
          r.space + "/" + r.match,
          (counts.get(r.space + "/" + r.match) || 0) + 1,
        );
    return counts;
  }, [all]);
  const canCompare = (r: Summary) =>
    r.match &&
    !busy(r.status) &&
    r.status !== "approval" &&
    (paired.get(r.space + "/" + r.match) || 0) > 1;
  const list = all.filter(
    (r) =>
      matchesSearch(r, search) &&
      (filter === "all" ||
        filter === r.workspace ||
        (filter === "approval" && r.status === "approval") ||
        (filter === "issues" && hasIssue(r)) ||
        (filter === "paired" && canCompare(r))),
  );
  const [pinned, pin] = useState("");
  const chosen = id
    ? all.find((r) => r.id === id)
    : list.find((r) => r.id === pinned) || list[0];
  const key = chosen?.id || "";
  useEffect(() => {
    if (key) pin(key);
  }, [key]);
  const details = useThread(key, 1200, chosen?.updated);
  const searchMode = (value: string, mode: string) => {
    setSearch(value);
    setFilter(mode);
    pin("");
    if (id) go("/overview", { replace: true });
  };
  if (!history.data) return <Pending error={history.isError} />;
  return (
    <div className={"content rReview" + (id ? " rHasFocus" : "")}>
      <section className="rList">
        <div className="between">
          <h1>
            {t("我的任务", "My tasks")}
            <small>
              {list.length === all.length
                ? all.length
                : list.length + " / " + all.length}
            </small>
          </h1>
          <select
            aria-label={t("筛选会话", "Filter chats")}
            value={filter}
            onChange={(e) => searchMode(search, e.target.value)}
          >
            <option value="all">{t("全部", "All")}</option>
            {(filter === "approval" ||
              all.some((r) => r.status === "approval")) && (
              <option value="approval">{t("待批准", "Pending review")}</option>
            )}
            <option value="issues">{t("有异常", "Issues")}</option>
            <option value="paired">{t("可对比", "Comparable")}</option>
            <option value="world">AppWorld</option>
            <option value="local">{t("本地文件", "Local files")}</option>
          </select>
        </div>
        <div className="rSearch">
          <Search size={16} />
          <input
            aria-label={t("搜索任务", "Search tasks")}
            placeholder={t(
              "搜索标题、模型或环境",
              "Find titles, models or spaces",
            )}
            value={search}
            onChange={(e) => searchMode(e.target.value, filter)}
          />
          {search && (
            <button
              onClick={() => searchMode("", filter)}
              aria-label={t("清空", "Clear")}
            >
              <X size={14} />
            </button>
          )}
        </div>
        <div className="rEntries">
          {list.map((r) => (
            <Link
              key={r.id}
              className={"rEntry" + (key === r.id ? " selectedEntry" : "")}
              to={"/overview/" + r.id}
              aria-current={key === r.id ? "true" : undefined}
            >
              <div className="between">
                <span>
                  {r.workspace === "world" ? (
                    <Globe2 size={14} />
                  ) : (
                    <Folder size={14} />
                  )}
                  {spaceName(r)}
                </span>
                <Stamp date={r.updated} compact />
              </div>
              <p>{r.title}</p>
              <div className="between">
                <span>
                  {modelName(r.model)}
                  {canCompare(r) && (
                    <GitCompareArrows
                      size={14}
                      aria-label={t("可对比", "Comparable")}
                    />
                  )}
                </span>
                <Status r={r} />
              </div>
            </Link>
          ))}
        </div>
        {all.length > 0 && !list.length && (
          <button className="backCase" onClick={() => searchMode("", "all")}>
            {t("清除筛选", "Clear filters")}
          </button>
        )}
      </section>
      <div className="rBody" key={key}>
        <Link className="rBack" to="/overview">
          <ArrowLeft size={15} />
          {t("我的任务", "My tasks")}
        </Link>
        {id && !key ? (
          <div className="rEmpty">
            <Search />
            <h2>{t("找不到这条会话", "Chat not found")}</h2>
            <Button asChild>
              <Link to="/overview">
                {t("返回任务列表", "Back to my tasks")}
              </Link>
            </Button>
          </div>
        ) : !key ? (
          <div className="rEmpty">
            {all.length ? <Search /> : <MessagesSquare />}
            <h2>
              {all.length
                ? t("没有匹配的会话", "No matching chats")
                : t("还没有执行记录", "No tasks yet")}
            </h2>
            <p>
              {all.length
                ? t(
                    "换个关键词或清除筛选条件。",
                    "Try another search or clear your filters.",
                  )
                : t(
                    "在会话里发出第一条指令，就能在这里查看工具结果和 GAIT 决策。",
                    "Send your first instruction to inspect tool results and GAIT decisions here.",
                  )}
            </p>
            {!all.length && (
              <Button asChild variant="primary">
                <Link to="/">
                  <SquarePen />
                  {t("开始会话", "Start a chat")}
                </Link>
              </Button>
            )}
          </div>
        ) : details.data ? (
          <Detail r={details.data} all={all} />
        ) : (
          <Pending error={details.isError} />
        )}
      </div>
    </div>
  );
}
