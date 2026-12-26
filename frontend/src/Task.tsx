import { ExportButton, NativeResult } from "./Native";
import { useState } from "react";
import {
  CircleCheck,
  Circle,
  LoaderCircle,
  ListChecks,
  ChevronDown,
  AlertCircle,
  Copy,
  Check,
  Table2,
  GitCompareArrows,
  Download,
  FileCheck2,
  FileText,
  Paperclip,
  X,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
} from "lucide-react";
import { Button } from "./ui";
import { settings, useText } from "./core";
import {
  type Row,
  type Plan,
  type TableResult,
  toolName,
  taskProblem,
  target,
  uri,
} from "./agentData";
import { downloadFile } from "./results";
import { markdownReport, tableCsv } from "./taskOutput";
import "./task.css";

export function TaskInputs({
  files,
  sheets,
  remove,
}: {
  files: string[];
  sheets?: Record<string, string>;
  remove?: (name: string) => void;
}) {
  const t = useText();
  if (!files.length) return null;
  return (
    <div className="taskInputs">
      {files.map((name, i) => (
        <span key={name} title={name}>
          <Paperclip size={13} />
          <small>{i + 1}</small>
          <b dir="auto">
            {name}
            {sheets?.[name] && " · " + sheets[name]}
          </b>
          {remove && (
            <button
              type="button"
              aria-label={t("移除 ", "Remove ") + name}
              onClick={() => remove(name)}
            >
              <X size={13} />
            </button>
          )}
        </span>
      ))}
    </div>
  );
}

export function TaskPlan({
  plan,
  inspect,
  active,
}: {
  plan: Plan;
  inspect: (seq: number) => void;
  active: boolean;
}) {
  const t = useText();
  const count = plan.steps.filter((s) => s.state === "valid").length;
  const complete = plan.phase === "done";
  const phase = complete
    ? t("执行计划", "Execution plan")
    : !active
      ? t("执行计划", "Execution plan")
      : {
          done: t("执行计划", "Execution plan"),
          plan: t("制定计划", "Planning"),
          repair: t("调整失败步骤", "Revising failed step"),
          run: t("执行计划", "Execution plan"),
          finish: t("整理结果", "Preparing results"),
        }[plan.phase];
  return (
    <details className="taskPlan" open={!complete}>
      <summary>
        <ListChecks size={17} />
        <strong>{phase}</strong>
        {!!plan.steps.length && (
          <span className="taskProgress">
            {plan.steps.map((s, i) => (
              <i key={i} className={s.state} />
            ))}
          </span>
        )}
        {!!plan.steps.length && (
          <span>
            {count} / {plan.steps.length}
          </span>
        )}
        <ChevronDown className="taskArrow" size={15} />
      </summary>
      <ol>
        {plan.steps.map((s, i) => {
          const row = { args: s.args } as Row;
          const Icon =
            s.state === "valid"
              ? CircleCheck
              : s.state === "running"
                ? LoaderCircle
                : s.state === "pending"
                  ? Circle
                  : AlertCircle;
          return (
            <li key={i}>
              <button
                onClick={() => s.seq && inspect(s.seq)}
                disabled={!s.seq}
                title={target(row)}
              >
                <Icon
                  size={15}
                  className={
                    "taskIcon " +
                    s.state +
                    (s.state === "running" && active ? " animate-spin" : "")
                  }
                />
                <b>{toolName(t, row)}</b>
                <span>{target(row)}</span>
                {s.tries > 1 && <small>{t("已调整", "Revised")}</small>}
                {s.seq && <small>#{s.seq}</small>}
              </button>
            </li>
          );
        })}
      </ol>
      {plan.error && (
        <p className="taskProblem" title={plan.error}>
          {taskProblem(t, plan.error)}
        </p>
      )}
    </details>
  );
}

export function Resume({
  onClick,
  disabled,
  model,
  replan,
}: {
  model: string;
  replan: boolean;
  onClick: () => void;
  disabled: boolean;
}) {
  const t = useText();
  return (
    <div className="taskResume">
      <span>
        {replan ? (
          t(
            "已更换模型。将原指令和文件放回草稿，发送后重新规划。",
            "Model changed. Restore the request and inputs, then send to plan again.",
          )
        ) : (
          <>
            <b>{model}</b> ·{" "}
            {t(
              "继续前将核对文件，保留仍有效的步骤。",
              "Inputs are rechecked. Verified steps are kept.",
            )}
          </>
        )}
      </span>
      <Button onClick={onClick} disabled={disabled}>
        <RotateCcw size={14} />
        {replan
          ? t("填入草稿", "Restore draft")
          : t("从断点继续", "Resume task")}
      </Button>
    </div>
  );
}

function TableView({
  data: d,
  row,
  thread,
}: {
  data: TableResult;
  row: Row;
  thread: string;
}) {
  const t = useText(),
    [page, setPage] = useState(0),
    [copied, copy] = useState(false);
  const names = Object.keys(d.sources),
    pages = Math.ceil(d.rows.length / 7);
  const search = d.metric === "search";
  function header(c: string) {
    if (d.counts) return c;
    if (c === "count") return t("记录数", "Count");
    const match = /^(sum|min|max|average)\((.+)\)$/.exec(c);
    if (!match) return c;
    const metric: Record<string, string> = {
      sum: t("合计", "Sum"),
      min: t("最小值", "Minimum"),
      max: t("最大值", "Maximum"),
      average: t("平均值", "Average"),
    };
    return match[2] + " · " + metric[match[1]];
  }
  const fileName =
    (search ? "matches" : d.counts ? "changes" : "summary") +
    "-" +
    row.seq +
    ".csv";
  const entries = d.counts
    ? [
        ["added", t("新增", "Added")],
        ["removed", t("移除", "Removed")],
        ["changed", t("变更", "Changed")],
        ["unchanged", t("不变", "Unchanged")],
      ]
    : [];
  const label = search
    ? t("匹配行", "Matching lines")
    : d.counts
      ? t("记录核对", "Reconciliation")
      : t("数据汇总", "Summary");
  return (
    <section className="taskResult" aria-label={label}>
      <div className="taskResultTop">
        <Table2 size={17} />
        <b>{label}</b>
        <span>
          {d.scanned.toLocaleString()} {t("行", "rows")}
        </span>
        <button
          title={t("复制表格", "Copy table")}
          aria-label={t("复制表格", "Copy table")}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(tableCsv(d).slice(1));
              copy(true);
              setTimeout(() => copy(false), 1600);
            } catch {
              copy(false);
            }
          }}
        >
          {copied ? <Check size={15} /> : <Copy size={15} />}
        </button>
        <button
          onClick={() =>
            downloadFile(fileName, tableCsv(d), "text/csv;charset=utf-8")
          }
        >
          <Download size={15} />
          CSV
        </button>
        <ExportButton thread={thread} seq={row.seq} fmt="xlsx" />
      </div>
      {d.worksheets && (
        <div className="toolSheetNames">
          {Object.entries(d.worksheets).map(([p, s]) => (
            <span key={p}>
              {p} · {s}
            </span>
          ))}
        </div>
      )}
      <div className="taskFacts">
        {search ? (
          <>
            <span>
              {t("关键词", "Keyword")} <b>{row.args?.query}</b>
            </span>
            <span>
              {t("匹配行", "Matching lines")} <b>{d.matched}</b>
            </span>
            {d.truncated && (
              <span>
                {t("仅展示和导出前 ", "Showing and exporting the first ")}
                {d.rows.length}
                {t(" 行", " matches")}
              </span>
            )}
          </>
        ) : d.counts ? (
          entries.map(([k, name]) => (
            <span key={k}>
              {name}
              <b>{d.counts?.[k] || 0}</b>
            </span>
          ))
        ) : (
          <>
            <span>
              {t("纳入记录", "Included")}
              <b>{d.matched}</b>
            </span>
            {d.metric !== "count" && (
              <span>
                {header(d.columns.at(-1) || "")}
                <b>{d.total || "—"}</b>
              </span>
            )}
            {row.args?.filter_column && (
              <span>
                {row.args.filter_column} = {row.args.filter_value}
              </span>
            )}
          </>
        )}
      </div>
      {d.rows.length ? (
        <div className="taskScroll" tabIndex={0}>
          <table>
            <thead>
              <tr>
                {d.columns.map((c, i) => (
                  <th key={i}>
                    {search
                      ? [
                          t("文件", "File"),
                          t("行号", "Line"),
                          t("原文片段", "Excerpt"),
                        ][i]
                      : header(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.rows.slice(page * 7, page * 7 + 7).map((r, i) => (
                <tr key={i}>
                  {r.map((cell, j) => (
                    <td key={j} title={cell}>
                      {cell || "—"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>
          {search
            ? t("未找到匹配行", "No matching lines")
            : d.counts
              ? t("未发现记录差异", "No differences found")
              : t("没有符合条件的记录", "No matching records")}
        </p>
      )}
      <div className="taskSources">
        <details>
          <summary>
            {names.length} {t("个来源", "sources")} <ChevronDown size={13} />
          </summary>
          {names.map((n) => (
            <p key={n}>
              {n} · {d.sources[n][1]}/{d.sources[n][0]}
            </p>
          ))}
        </details>
        {pages > 1 && (
          <div>
            <button
              aria-label={t("上一页", "Previous page")}
              disabled={!page}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft size={15} />
            </button>
            {page + 1}/{pages}
            <button
              aria-label={t("下一页", "Next page")}
              disabled={page >= pages - 1}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight size={15} />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

export function Evidence({
  row,
  thread,
  openPage,
}: {
  row: Row;
  thread: string;
  openPage?: (url: string) => void;
}) {
  const t = useText(),
    [error, setError] = useState(false);
  if (row.state !== "valid") return null;
  if (row.native && !row.file)
    return <NativeResult data={row.native} openPage={openPage} />;
  if (row.file) {
    const file = row.file;
    const receive = async () => {
      try {
        const res = await fetch(
          "/api/v1/" + uri(thread) + "/files/" + row.seq,
          { cache: "no-store" },
        );
        if (!res.ok) throw new Error();
        const blob = await res.blob(),
          url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = file.name.split("/").at(-1) || "result.txt";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setError(false);
      } catch {
        setError(true);
      }
    };
    return (
      <div className="taskReceipt">
        <FileCheck2 size={20} />
        <div>
          <b>{file.name}</b>
          {row.native?.source && (
            <small>
              {t("来源", "Source")} · {row.native.source}
            </small>
          )}
          <small>
            {t("已保存并回读", "Saved and verified")} ·{" "}
            {file.bytes.toLocaleString()} B
          </small>
        </div>
        <Button onClick={() => void receive()}>
          <Download size={15} />
          {t("下载", "Download")}
        </Button>
        {error && (
          <p role="alert">
            {t(
              "无法核实这个版本，文件可能已经变更。",
              "This version could not be verified. The file may have changed.",
            )}
          </p>
        )}
      </div>
    );
  }
  const d = row.data;
  if (!d) return null;
  if ("diff" in d)
    return (
      <section className="taskResult">
        <div className="taskResultTop">
          <GitCompareArrows size={17} />
          <b>{t("文本差异", "Document changes")}</b>
          <span>
            {d.same
              ? t("内容相同", "Identical")
              : "+" + d.added + " / −" + d.removed}
          </span>
          {d.diff && (
            <button
              onClick={() =>
                downloadFile(
                  "comparison-" + row.seq + ".diff",
                  d.diff,
                  "text/plain;charset=utf-8",
                )
              }
            >
              <Download size={15} />
              DIFF
            </button>
          )}
        </div>
        {d.diff && (
          <details className="taskDiff" open={d.added + d.removed <= 16}>
            <summary>
              {t("查看差异", "Inspect diff")} <ChevronDown size={14} />
            </summary>
            <pre className="aDiff">
              {d.diff.split("\n").map((l, i) => (
                <span
                  key={i}
                  className={
                    i < 2 || l.startsWith("@@")
                      ? "meta"
                      : l.startsWith("+")
                        ? "add"
                        : l.startsWith("-")
                          ? "remove"
                          : ""
                  }
                >
                  {l}
                  {"\n"}
                </span>
              ))}
            </pre>
          </details>
        )}
      </section>
    );
  return <TableView row={row} data={d} thread={thread} />;
}

export function ReportLink({
  thread,
  rows,
  answer,
  reuse,
}: {
  thread: string;
  rows: Row[];
  answer: Row;
  reuse?: (files: string[], sheets?: Record<string, string>) => void;
}) {
  const t = useText(),
    { lang } = settings();
  const index = rows
    .slice(0, answer.seq)
    .reverse()
    .find((r) => r.type === "user");
  if (!index?.plan) return null;
  const batch = rows.filter((r) => r.seq >= index.seq && r.seq <= answer.seq);
  return (
    <div className="taskFooter">
      <button
        className="taskReport"
        onClick={() =>
          downloadFile(
            "GAIT-" + answer.at.slice(0, 10) + "-" + answer.seq + ".md",
            markdownReport(batch, lang === "en"),
            "text/markdown;charset=utf-8",
          )
        }
      >
        <FileText size={16} />
        {t("下载报告", "Download report")}
        <span>Markdown</span>
        <Download size={15} />
      </button>
      <ExportButton thread={thread} seq={answer.seq} fmt="docx" />
      <ExportButton thread={thread} seq={answer.seq} fmt="pdf" />
      {reuse && !!index.files?.length && !batch.some((r) => r.native?.move) && (
        <button
          className="taskReuse"
          onClick={() => reuse(index.files!, index.sheets)}
          title={t(
            "将这组文件添加到草稿。新任务会重新读取当前版本。",
            "Attach the same files to your draft. New tasks read the latest versions.",
          )}
        >
          <Paperclip size={14} />
          {t("沿用文件", "Reuse inputs")}
        </button>
      )}
    </div>
  );
}
