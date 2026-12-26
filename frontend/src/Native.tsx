import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  LoaderCircle,
  Paperclip,
} from "lucide-react";
import { Button } from "./ui";
import { settings, useText } from "./core";
import { taskProblem, uri, type Row, type Thread } from "./agentData";
import "./localTools.css";

type PreviewData = {
  text?: string;
  start: number;
  length?: number;
  tables?: number;
  pages?: number;
  empty_pages?: number[];
  headers?: string[];
  rows?: number;
  sample?: string[][];
  formulas?: number;
  sheet?: string;
  sheets?: string[];
};

export function useDocument(
  space: string,
  path: string,
  sheet = "",
  start = 0,
) {
  return useQuery({
    queryKey: ["document-preview", space, path, sheet, start],
    queryFn: async ({ signal }) => {
      const res = await fetch("/api/v1/agent/document-preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ space, path, sheet, start }),
        signal,
      });
      if (!res.ok)
        throw new Error((await res.json()).detail || "unsupported_document");
      return res.json() as Promise<PreviewData>;
    },
    enabled: Boolean(path),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

export function PreviewPane({
  space,
  path,
  initial = "",
  back,
  attach,
}: {
  space: string;
  path: string;
  initial?: string;
  back: () => void;
  attach: (sheet?: string) => void;
}) {
  const t = useText(),
    [sheet, pick] = useState(initial),
    [start, go] = useState(0);
  const { data, isPending, error } = useDocument(space, path, sheet, start);
  const count = data?.rows ?? data?.length ?? 0,
    size = data?.headers ? 8 : 3500;
  return (
    <section className="nativePreview">
      <div className="localTop">
        <button className="nativeBack" onClick={back}>
          <ArrowLeft size={15} />
          {t("文件", "Files")}
        </button>
        <b dir="auto">{path}</b>
        <Button
          disabled={!data}
          onClick={() => attach(data?.sheet)}
          variant="primary"
        >
          <Paperclip size={15} />
          {t("添加到对话", "Attach")}
        </Button>
      </div>
      {isPending && (
        <p className="localHint" role="status">
          <LoaderCircle size={16} className="animate-spin" />
          {t("正在本机解析…", "Reading locally…")}
        </p>
      )}
      {error && (
        <p role="alert" className="localError">
          {taskProblem(t, error.message)}
        </p>
      )}
      {data && (
        <>
          <div className="localMeta">
            {data.sheets && (
              <label>
                {t("工作表", "Sheet")}
                <select
                  value={data.sheet}
                  onChange={(e) => {
                    pick(e.target.value);
                    go(0);
                  }}
                >
                  {data.sheets.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </label>
            )}
            {data.headers ? (
              <span>
                {count} {t("行", "rows")} · {data.headers.length}{" "}
                {t("列", "columns")}
              </span>
            ) : (
              <span>
                {!!data.pages && (
                  <>
                    {data.pages} {t("页", "pages")} ·{" "}
                  </>
                )}
                {count.toLocaleString()} {t("字符", "characters")}
                {!!data.tables && (
                  <>
                    {" "}
                    · {data.tables} {t("张表格", "tables")}
                  </>
                )}
              </span>
            )}
          </div>
          {!!data.formulas && (
            <p className="localHint">
              {t(
                "公式保留为文本，不会执行。参与计算前请先转成数值。",
                "Formulas remain text. Convert them to values before computing.",
              )}
            </p>
          )}
          {!!data.empty_pages?.length && (
            <p className="localHint">
              {t("以下页未提取到文字", "No text on pages")}{" "}
              {data.empty_pages.join(", ")}
            </p>
          )}
          {data.headers ? (
            <div className="nativeGrid">
              <table>
                <thead>
                  <tr>
                    {data.headers.map((h, i) => (
                      <th key={i}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.sample?.map((row, i) => (
                    <tr key={i}>
                      {row.map((cell, j) => (
                        <td key={j}>{cell}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <pre className="nativeBody">{data.text}</pre>
          )}
          <div className="localFoot">
            <small>{t("仅本地预览", "Local preview only")}</small>
            <div className="pageNav">
              <button
                aria-label={t("上一页", "Previous page")}
                disabled={!start}
                onClick={() => go(Math.max(0, start - size))}
              >
                <ChevronLeft size={15} />
              </button>
              {Math.floor(start / size) + 1} /{" "}
              {Math.max(1, Math.ceil(count / size))}
              <button
                aria-label={t("下一页", "Next page")}
                disabled={start + size >= count}
                onClick={() => go(start + size)}
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

export function ExportButton({
  thread,
  seq,
  fmt,
}: {
  thread: string;
  seq: number;
  fmt: "docx" | "pdf" | "xlsx";
}) {
  const t = useText(),
    { lang } = settings(),
    [pending, set] = useState(false),
    [error, fail] = useState(false);
  const label = { pdf: "PDF", docx: "Word", xlsx: "Excel" }[fmt];
  async function receive() {
    set(true);
    fail(false);
    try {
      const response = await fetch(
        "/api/v1/" +
          uri(thread) +
          "/exports/" +
          seq +
          "?fmt=" +
          fmt +
          "&lang=" +
          (lang === "en" ? "en" : "zh"),
        { cache: "no-store" },
      );
      if (!response.ok) throw new Error();
      const url = URL.createObjectURL(await response.blob()),
        a = document.createElement("a");
      a.href = url;
      a.download = "GAIT-" + seq + "." + fmt;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch {
      fail(true);
    } finally {
      set(false);
    }
  }
  return (
    <>
      <button
        className="nativeExport"
        aria-label={t("下载 ", "Download ") + label}
        disabled={pending}
        onClick={receive}
      >
        {pending ? (
          <LoaderCircle size={14} className="animate-spin" />
        ) : (
          <Download size={14} />
        )}
        {label}
      </button>
      {error && (
        <small role="alert" className="localError">
          {t("无法导出，请核对结果。", "Export failed. Check the result.")}
        </small>
      )}
    </>
  );
}

export function ApprovalText({ pending: p }: { pending: Thread["pending"] }) {
  const t = useText();
  if (!p.kind) return null;
  return (
    <div className="nativeExplain">
      {p.kind === "python" ? (
        <>
          {t(
            "以下代码在隔离进程运行，限时 2 秒，无法直接访问电脑文件、网络或终端。",
            "Isolated Python has 2 seconds and no direct access to files, network or shell.",
          )}
          {p.input && (
            <b>
              {t("表格输入", "Table input")} · {p.input}
              {p.sheet && " · " + p.sheet} → rows
            </b>
          )}
        </>
      ) : p.kind === "browse" ? (
        p.path?.startsWith("https://") ? (
          t(
            "向此网址发送一次 GET 请求。指定文档站点可使用系统代理。不带登录信息，不加载外部资源，不跟随跳转。",
            "One GET without login data, external resources or redirects. Approved reference sites may use the system proxy.",
          )
        ) : (
          t(
            "离线读取这份 HTML，禁用脚本与外部资源。",
            "Reads this HTML offline. Scripts and external resources are disabled.",
          )
        )
      ) : p.kind === "organize" ? (
        p.move ? (
          t(
            "移动后原路径将不再存在，请核对目标位置。",
            "Moving removes the original path. Check the destination.",
          )
        ) : (
          t(
            "复制到分类文件夹，保留原文件，不覆盖已有内容。",
            "Copies into a category folder. Originals are kept and existing files are never overwritten.",
          )
        )
      ) : (
        t(
          "仅转换正文和表格文字。图片、公式与原排版不会保留。",
          "Converts extracted text only. Images, formulas and original layout are omitted.",
        )
      )}
    </div>
  );
}

export function NativeResult({
  data: d,
  openPage,
}: {
  data: NonNullable<Row["native"]>;
  openPage?: (url: string) => void;
}) {
  const t = useText(),
    [copied, copy] = useState(false);
  if (d.skipped)
    return (
      <div className="nativeSkip">
        {t(
          "相同内容已存在，保留原文件",
          "Identical file exists. Original preserved",
        )}{" "}
        · {d.path}
      </div>
    );
  if (d.kind !== "browse" && d.kind !== "python") return null;
  const web = d.kind === "browse";
  return (
    <section className="taskResult nativeResult">
      <div className="taskResultTop">
        <FileText size={16} />
        <b>
          {web
            ? d.title || t("网页正文", "Page text")
            : t("运行输出", "Python output")}
        </b>
        <span>
          {web
            ? String(d.matched) + " / " + d.lines + " " + t("行", "lines")
            : d.input
              ? String(d.records) + " " + t("行输入", "input rows")
              : "Monty"}
        </span>
        {d.output && (
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(d.output!);
                copy(true);
                setTimeout(() => copy(false), 1700);
              } catch {
                copy(false);
              }
            }}
          >
            {copied ? t("已复制", "Copied") : t("复制", "Copy")}
          </button>
        )}
      </div>
      <pre className="nativeBody">
        {d.output ||
          (web
            ? t("未找到匹配的可见文字。", "No visible matches.")
            : t("执行完成，无输出。", "Completed without output."))}
      </pre>
      {d.truncated && (
        <small>
          {t(
            "只展示前 12,000 个字符。",
            "Showing the first 12,000 characters.",
          )}
        </small>
      )}
      {!!d.code && (
        <details>
          <summary>{t("查看已运行的代码", "View executed code")}</summary>
          <pre className="nativeBody">{d.code}</pre>
        </details>
      )}
      {!!d.headings?.length && (
        <details>
          <summary>
            {t("页面标题", "Headings")} · {d.headings.length}
          </summary>
          <ul>
            {d.headings.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        </details>
      )}
      {!!d.links?.length && (
        <details>
          <summary>
            {t("页面链接", "Page links")} · {d.links.length}
          </summary>
          {d.links.map(([title, url], i) => (
            <p key={i}>
              <b>{title}</b>
              <br />
              {url}
              {openPage && (
                <button className="nativeNext" onClick={() => openPage(url)}>
                  {t("在本地工具中预览", "Review in local tools")}
                </button>
              )}
            </p>
          ))}
        </details>
      )}
    </section>
  );
}
