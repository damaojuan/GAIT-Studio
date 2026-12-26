import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  Braces,
  Check,
  ChevronRight,
  Columns2,
  FileOutput,
  FolderTree,
  Globe,
  HardDrive,
  ListFilter,
  Search,
  Sheet,
  ShieldCheck,
  X,
} from "lucide-react";
import { api, settings, useText, type S } from "./core";
import { Button } from "./ui";
import { useDocument } from "./Native";
import { taskProblem, type Thread } from "./agentData";

type Kind = S["Tool"]["kind"];
type Payload = {
  model: "local-tools";
  space: string;
  files: string[];
  sheets: Record<string, string>;
  message: string;
  request_id: string;
  tool: Partial<S["Tool"]> & { kind: Kind };
};
type Props = {
  initialUrl?: string;
  space: string;
  attached: string[];
  sheets: Record<string, string>;
  ready: (thread: Thread) => void;
};

const tables = /\.(csv|xlsx)$/i,
  docs = /\.(txt|md|docx|pdf)$/i;
const accepts: Record<Kind, RegExp> = {
  aggregate: tables,
  reconcile: tables,
  compare: /\.(txt|md|docx|pdf|py|html|json|csv|xlsx|ts|tsx|js|css)$/i,
  search: /\.(?!csv$|xlsx$)[^.]+$/i,
  convert: docs,
  organize: /./,
  python: /\.(py|csv|xlsx)$/i,
  browse: /\.html$/i,
};

export default function LocalTools(props: Props) {
  const t = useText(),
    [kind, choose] = useState<Kind | undefined>(
      props.initialUrl ? "browse" : undefined,
    );
  const items = [
    [
      "aggregate",
      Sheet,
      t("汇总表格", "Summarize tables"),
      t("按列分组、求和或计数", "Group, total or count rows"),
    ],
    [
      "convert",
      FileOutput,
      t("转换文档", "Convert a document"),
      t("将正文另存为 Word、PDF 或文本", "Save text as Word, PDF or TXT"),
    ],
    [
      "reconcile",
      Columns2,
      t("表格对账", "Reconcile tables"),
      t("按唯一标识找出增删和改动", "Find record changes by key"),
    ],
    [
      "compare",
      ArrowRightLeft,
      t("比较文件", "Compare files"),
      t("逐行查看两个版本的差异", "Review changes line by line"),
    ],
    [
      "search",
      ListFilter,
      t("跨文件搜索", "Search files"),
      t("定位关键词和原文行号", "Find text and source lines"),
    ],
    [
      "organize",
      FolderTree,
      t("整理文件", "Organize files"),
      t("按类型归类并跳过相同内容", "Sort by type and skip duplicates"),
    ],
    [
      "python",
      Braces,
      t("运行 Python", "Run Python"),
      t("隔离运行脚本或一段代码", "Run an isolated script or snippet"),
    ],
    [
      "browse",
      Globe,
      t("读取网页", "Read a page"),
      t("提取静态网页正文并查找文字", "Read and search static HTML"),
    ],
  ] as const;
  const active = items.find(([key]) => key === kind);
  if (kind && active)
    return (
      <Configure
        key={kind}
        {...props}
        kind={kind}
        title={active[2]}
        back={() => choose(undefined)}
      />
    );
  return (
    <div className="toolPalette">
      <div className="localHint">
        <HardDrive size={16} />
        {t(
          "直接在本机完成，无需调用模型。",
          "Run on this device without a model.",
        )}
      </div>
      <div className="toolCards">
        {items.map(([key, Icon, title, detail]) => (
          <button key={key} onClick={() => choose(key)}>
            <i>
              <Icon size={19} />
            </i>
            <span>
              <b>{title}</b>
              <small>{detail}</small>
            </span>
            <ChevronRight size={15} />
          </button>
        ))}
      </div>
      <div className="localHint">
        <ShieldCheck size={16} />
        {t(
          "写入、移动、运行代码和浏览网页均需逐次批准。",
          "File changes, code and browsing require approval each time.",
        )}
      </div>
    </div>
  );
}

function SheetPicker({
  space,
  name,
  value,
  onChange,
}: {
  space: string;
  name: string;
  value?: string;
  onChange: (sheet: string) => void;
}) {
  const t = useText();
  const { data, error } = useDocument(space, name, value);
  return (
    <div className="toolSheet">
      <label>
        <span>{name}</span>
        <select
          aria-label={t("工作表", "Sheet") + " · " + name}
          disabled={!data}
          value={data?.sheet || ""}
          onChange={(e) => onChange(e.target.value)}
        >
          {data?.sheets?.map((s) => <option key={s}>{s}</option>) || (
            <option>{error ? "—" : t("读取中", "Loading")}</option>
          )}
        </select>
      </label>
      {error && (
        <small className="localError">{taskProblem(t, error.message)}</small>
      )}
      {!!data?.formulas && (
        <small>{t("公式按文本读取", "Formulas are read as text")}</small>
      )}
    </div>
  );
}

function Configure({
  initialUrl,
  space,
  attached,
  sheets,
  kind,
  title,
  back,
  ready,
}: Props & { kind: Kind; title: string; back: () => void }) {
  const t = useText(),
    lang = settings((s) => s.lang) === "en" ? "en" : "zh";
  const [filter, search] = useState(""),
    [busy, wait] = useState(false),
    [error, fail] = useState("");
  const [column, measure] = useState(""),
    [group, groupBy] = useState(""),
    [op, stat] = useState<NonNullable<S["Tool"]["op"]>>("sum");
  const [code, edit] = useState(""),
    [url, address] = useState(initialUrl || ""),
    [query, find] = useState("");
  const [folder, to] = useState(""),
    [move, moving] = useState(false);
  const [format, convert] = useState<NonNullable<S["Tool"]["format"]>>("pdf");
  const [selectedSheets, pickSheet] = useState(sheets);
  const max =
    kind === "convert" || kind === "browse"
      ? 1
      : ["reconcile", "compare", "python"].includes(kind)
        ? 2
        : 8;
  const [picked, pick] = useState(() => {
    const files = attached.filter((p) => accepts[kind].test(p));
    if (kind === "python")
      return [
        files.find((p) => /\.py$/i.test(p)),
        files.find((p) => tables.test(p)),
      ].filter((p): p is string => !!p);
    return files.slice(0, max);
  });
  const python = kind === "python",
    browser = kind === "browse",
    adHoc = python || browser;
  const [inline, toggle] = useState(
    (python && !picked.some((p) => /\.py$/i.test(p))) ||
      (browser && (!!initialUrl || !picked.length)),
  );
  const sourceFiles = picked.filter(
    (name) => !inline || !adHoc || (python && tables.test(name)),
  );
  const showPicker = !browser || !inline;
  const paths = useQuery({
    queryKey: ["files", space],
    queryFn: () =>
      api<string[]>("agent/files?space=" + encodeURIComponent(space)),
    staleTime: 0,
    enabled: showPicker,
  });
  const matches =
    paths.data?.filter(
      (name) =>
        accepts[kind].test(name) &&
        (!python || !inline || tables.test(name)) &&
        name.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()),
    ) || [];
  function select(name: string) {
    if (picked.includes(name)) {
      pick(picked.filter((p) => p !== name));
      return;
    }
    if (python) {
      pick([
        ...picked.filter((p) => tables.test(p) !== tables.test(name)),
        name,
      ]);
      return;
    }
    if (max === 1) {
      pick([name]);
      return;
    }
    if (picked.length < max) pick([...picked, name]);
  }
  const spreadsheet = kind === "aggregate" || kind === "reconcile";
  const table = useDocument(
    space,
    spreadsheet ? sourceFiles[0] || "" : "",
    selectedSheets[sourceFiles[0]] || "",
  );
  const formats = (["pdf", "docx", "txt"] as const).filter(
    (f) => !sourceFiles[0]?.toLowerCase().endsWith("." + f),
  );
  const output = formats.includes(format) ? format : formats[0];
  const action = ["aggregate", "search", "compare", "reconcile"].includes(kind);
  const valid =
    (python
      ? inline
        ? !!code.trim()
        : sourceFiles.some((p) => /\.py$/i.test(p))
      : browser && inline
        ? /^https:\/\/[^\s#?@]+$/i.test(url.trim())
        : kind === "reconcile" || kind === "compare"
          ? sourceFiles.length === 2
          : !!sourceFiles.length) &&
    (kind !== "reconcile" || !!column.trim()) &&
    (kind !== "aggregate" || op === "count" || !!column.trim()) &&
    (kind !== "search" || !!query.trim());
  async function run() {
    if (!valid || busy) return;
    wait(true);
    fail("");
    const tool: Payload["tool"] = { kind, lang };
    const names = sourceFiles.map((name) =>
      selectedSheets[name] ? name + " · " + selectedSheets[name] : name,
    );
    let summary = names.join(lang === "zh" ? "、" : ", ");
    if (kind === "aggregate") {
      Object.assign(tool, {
        op,
        column: op === "count" ? "" : column.trim(),
        group_by: group.trim(),
      });
      const namesByOp = {
        sum: t("求和", "Sum"),
        count: t("计数", "Count"),
        min: t("最小值", "Minimum"),
        max: t("最大值", "Maximum"),
        average: t("平均值", "Average"),
      };
      summary = [namesByOp[op], tool.column, tool.group_by, summary]
        .filter(Boolean)
        .join(" · ");
    }
    if (kind === "reconcile") {
      tool.key = column.trim();
      summary = tool.key + " · " + summary;
    }
    if (kind === "organize") {
      Object.assign(tool, { folder: folder.trim(), move });
      summary =
        (move ? t("移动", "Move") : t("复制", "Copy")) + " · " + summary;
    }
    if (kind === "convert") {
      tool.format = output;
      summary += " → " + output.toUpperCase();
    }
    if (kind === "python" && inline) {
      tool.code = code;
      summary = [t("代码片段", "Snippet"), summary].filter(Boolean).join(" · ");
    }
    if (browser && inline) {
      tool.url = url.trim();
      summary = tool.url;
    }
    if (kind === "search" || browser) {
      tool.query = query.trim();
      if (tool.query) summary += " · " + tool.query;
    }
    const payload: Payload = {
      space,
      model: "local-tools",
      request_id: crypto.randomUUID(),
      message: title + " · " + summary,
      files: sourceFiles,
      sheets: Object.fromEntries(
        sourceFiles
          .filter((p) => selectedSheets[p])
          .map((p) => [p, selectedSheets[p]]),
      ),
      tool,
    };
    try {
      ready(await api<Thread>("agent/turn", payload));
    } catch (e) {
      fail(
        (e as Error).message === "409"
          ? t(
              "已有任务正在执行，请稍后重试。",
              "Another task is running. Try again shortly.",
            )
          : t(
              "请检查文件、参数和权限。网址须为不含查询参数的公开 HTTPS 地址。",
              "Check the files, arguments and permissions. Use a public HTTPS URL without parameters.",
            ),
      );
    } finally {
      wait(false);
    }
  }
  return (
    <section className="localSetup">
      <div className="localTop">
        <button className="nativeBack" disabled={busy} onClick={back}>
          <ArrowLeft size={15} />
          {t("全部工具", "All tools")}
        </button>
        <b>{title}</b>
      </div>
      {adHoc && (
        <div className="localTabs">
          <button
            aria-pressed={inline}
            onClick={() => {
              toggle(true);
              search("");
            }}
          >
            {python ? t("输入代码", "Enter code") : t("公开网址", "Public URL")}
          </button>
          <button
            aria-pressed={!inline}
            onClick={() => {
              toggle(false);
              search("");
            }}
          >
            {python
              ? t("选择脚本", "Select script")
              : t("本地 HTML", "Local HTML")}
          </button>
        </div>
      )}
      {inline && python && (
        <label>
          Python
          <textarea
            className="localCode"
            spellCheck={false}
            maxLength={12000}
            value={code}
            onChange={(e) => edit(e.target.value)}
            placeholder={t(
              "输入代码，可用 rows 读取下方选择的表格。",
              "Enter code. Use rows for the optional table below.",
            )}
          />
        </label>
      )}
      {inline && browser && (
        <label>
          HTTPS
          <input
            type="url"
            maxLength={1024}
            placeholder="https://"
            value={url}
            onChange={(e) => address(e.target.value)}
          />
        </label>
      )}
      {showPicker && (
        <>
          <label className="localFilter">
            <span>
              {python
                ? inline
                  ? t("表格输入（可选）", "Table input (optional)")
                  : t(
                      "一个 Python 脚本，可另选一张表格",
                      "One Python file and an optional table",
                    )
                : max === 2
                  ? t("按先后顺序选择两个文件", "Select the two files in order")
                  : max === 1
                    ? t("选择文件", "Select a file")
                    : t("选择文件，最多 8 个", "Select up to 8 files")}
            </span>
            <div>
              <Search size={15} />
              <input
                value={filter}
                onChange={(e) => search(e.target.value)}
                placeholder={t("筛选文件名", "Filter by filename")}
              />
            </div>
          </label>
          <div className="localPaths">
            {matches.map((name) => {
              const n = sourceFiles.indexOf(name);
              return (
                <button
                  key={name}
                  aria-pressed={n >= 0}
                  disabled={
                    !python && max > 1 && n < 0 && sourceFiles.length >= max
                  }
                  onClick={() => select(name)}
                >
                  <i>{n >= 0 ? max === 1 ? <Check size={13} /> : n + 1 : ""}</i>
                  <span>{name}</span>
                  <small>{name.split(".").at(-1)?.toUpperCase()}</small>
                </button>
              );
            })}
            {!matches.length && (
              <p>
                {paths.isLoading
                  ? t("读取中…", "Loading…")
                  : paths.isError
                    ? t("无法列出文件", "File list unavailable")
                    : t(
                        "这个文件夹里没有匹配的文件。",
                        "No matching files in this folder.",
                      )}
              </p>
            )}
          </div>
          {!!sourceFiles.length && (
            <div className="localPicked">
              {sourceFiles.map((n, i) => (
                <button key={n} onClick={() => select(n)}>
                  {i + 1} · {n}
                  <X size={13} />
                </button>
              ))}
            </div>
          )}
          {kind !== "organize" &&
            sourceFiles
              .filter((n) => /\.xlsx$/i.test(n))
              .map((name) => (
                <SheetPicker
                  key={name}
                  space={space}
                  name={name}
                  value={selectedSheets[name]}
                  onChange={(s) => {
                    pickSheet((old) => ({ ...old, [name]: s }));
                    if (name === sourceFiles[0]) {
                      measure("");
                      groupBy("");
                    }
                  }}
                />
              ))}
        </>
      )}
      {spreadsheet && (
        <div className="localFields">
          {kind === "aggregate" && (
            <label>
              {t("统计方式", "Calculation")}
              <select
                value={op}
                onChange={(e) => stat(e.target.value as typeof op)}
              >
                {[
                  ["sum", t("求和", "Sum")],
                  ["count", t("计数", "Count")],
                  ["average", t("平均值", "Average")],
                  ["min", t("最小值", "Minimum")],
                  ["max", t("最大值", "Maximum")],
                ].map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(op !== "count" || kind === "reconcile") && (
            <label>
              {kind === "aggregate"
                ? t("数值列", "Value column")
                : t("唯一标识列", "Unique key")}
              <input
                list="toolColumns"
                value={column}
                onChange={(e) => measure(e.target.value)}
                maxLength={180}
                placeholder={t("选择或输入列名", "Select or enter a column")}
              />
            </label>
          )}
          {kind === "aggregate" && (
            <label>
              {t("分组列（可选）", "Group by (optional)")}
              <input
                list="toolColumns"
                value={group}
                onChange={(e) => groupBy(e.target.value)}
                maxLength={180}
                placeholder={t("全部记录", "All rows")}
              />
            </label>
          )}
          <datalist id="toolColumns">
            {table.data?.headers?.map((h, i) => (
              <option key={i} value={h} />
            ))}
          </datalist>
        </div>
      )}
      {table.data?.headers && spreadsheet && (
        <small className="localHint">
          {t("可用列", "Columns")} · {table.data.headers.join(" · ")}
        </small>
      )}
      {(kind === "search" || browser) && (
        <label>
          {browser
            ? t("查找文字（可选）", "Find text (optional)")
            : t("关键词", "Search term")}
          <input
            value={query}
            maxLength={180}
            onChange={(e) => find(e.target.value)}
          />
        </label>
      )}
      {kind === "convert" && (
        <>
          <label>
            {t("保存格式", "Save as")}
            <select
              value={output}
              onChange={(e) => convert(e.target.value as typeof output)}
            >
              {formats.map((f) => (
                <option key={f} value={f}>
                  {f === "docx" ? "Word (.docx)" : f.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
          <p className="localHint">
            {t(
              "提取文字并另存新文件，不保留图片与版式。扫描件需要先做文字识别。",
              "Saves extracted text in a new file without images or layout. Scans need OCR first.",
            )}
          </p>
        </>
      )}
      {kind === "organize" && (
        <>
          <label>
            {t("目标文件夹", "Destination folder")}
            <input
              value={folder}
              maxLength={150}
              onChange={(e) => to(e.target.value)}
              placeholder={t("整理", "Organized")}
            />
          </label>
          <div className="localTabs">
            <button aria-pressed={!move} onClick={() => moving(false)}>
              {t("复制，保留原件", "Copy and keep originals")}
            </button>
            <button aria-pressed={move} onClick={() => moving(true)}>
              {t("移动原件", "Move originals")}
            </button>
          </div>
          <small className="localHint">
            {t(
              "文件会按类型放入子目录。内容相同则跳过，重名则自动编号。",
              "Files are grouped by type. Identical files are skipped and conflicting names are numbered.",
            )}
          </small>
        </>
      )}
      {python && (
        <p className="localHint">
          {t(
            "支持基础 Python 计算，限时 2 秒。rows 为表格字典列表，单元格值是字符串。无法访问文件系统、网络或终端。",
            "Basic Python, 2 seconds. The rows variable holds dictionaries with string cells. No filesystem, network or shell.",
          )}
        </p>
      )}
      {browser && (
        <p className="localHint">
          {inline
            ? t(
                "仅获取指定页面，不带登录信息，不执行网页脚本或跳转。请使用不含参数的 HTTPS 地址。",
                "Reads one HTTPS page without parameters, cookies, site scripts or redirects.",
              )
            : t(
                "离线读取本地 HTML，屏蔽脚本和外部资源。",
                "Reads HTML offline with scripts and external resources blocked.",
              )}
        </p>
      )}
      {error && (
        <p role="alert" className="localError">
          {error}
        </p>
      )}
      <div className="localFoot">
        <small>
          <HardDrive size={14} />
          {t("独立会话 · 不调用模型", "New chat · No model calls")}
        </small>
        <Button disabled={!valid || busy} variant="primary" onClick={run}>
          {busy
            ? t("正在准备…", "Preparing…")
            : action
              ? t("开始处理", "Run tool")
              : t("预览并确认", "Review operation")}
          <ArrowRight size={15} />
        </Button>
      </div>
    </section>
  );
}
