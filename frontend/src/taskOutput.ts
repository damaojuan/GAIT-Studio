import type { Row, TableResult } from "./agentData";
import { rowsCsv } from "./results";

// Quote untrusted text in Markdown, including remote images and HTML.
function plain(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([\\`*_{}[\]()|#+!~])/g, "\\$1")
    .replace(/[\r\n]+/g, " ");
}

export function tableCsv(data: TableResult) {
  return "\uFEFF" + rowsCsv([data.columns, ...data.rows], true);
}

export function markdownReport(rows: Row[], english: boolean) {
  const question = rows.find((r) => r.type === "user");
  const answer = [...rows].reverse().find((r) => r.type === "answer");
  if (!question || !answer) return "";
  const title = (zh: string, en: string) => (english ? en : zh);
  const report = [
    "# " + title("任务报告", "Task report"),
    "",
    plain(question.text),
    "",
    "## " + title("结论", "Findings"),
    "",
    ...answer.text.split(/\r\n?|\n/).map(plain),
    "",
  ];
  const files = new Set<string>(question.files || []);
  for (const r of rows) {
    if (r.type !== "tool" || r.state !== "valid") continue;
    if (r.side === "read") {
      if (typeof r.args?.path === "string" && r.args.path)
        files.add(r.args.path);
      for (const name of r.args?.paths || []) files.add(name);
    }
    if (r.native?.kind === "python" || r.native?.kind === "browse") {
      const native = r.native;
      report.push(
        "## " +
          plain(
            native.title ||
              (native.kind === "python"
                ? title("运行输出", "Python output")
                : title("网页正文", "Page text")),
          ),
        "",
      );
      if (native.url) report.push(plain(native.url), "");
      report.push(...(native.output || "").split(/\r\n?|\n/).map(plain), "");
      if (native.truncated) report.push(title("仅展示部分内容", "Excerpt"), "");
    }
    if (r.file)
      report.push(title("已保存", "Saved") + " · " + plain(r.file.name), "");
    const d = r.data;
    if (!d) continue;
    if ("diff" in d) {
      const changes = d.diff.split(/\r\n?|\n/).map((s) => "    " + s);
      report.push(
        "## " + title("文本差异", "Document changes"),
        "",
        "+" + d.added + " / −" + d.removed,
        "",
        ...changes,
        "",
      );
      continue;
    }
    const names = Object.keys(d.sources);
    const format = (cells: string[]) =>
      "| " + cells.map(plain).join(" | ") + " |";
    report.push(
      "## " +
        (d.metric === "search"
          ? title("匹配行", "Matching lines")
          : d.counts
            ? title("核对结果", "Reconciliation")
            : title("汇总结果", "Summary table")),
      "",
      ...names.map(
        (n) =>
          "- " +
          plain(n) +
          " · " +
          d.sources[n][0] +
          title(" 行", " rows") +
          (d.sources[n][1] !== d.sources[n][0]
            ? title("，匹配 ", ", matched ") + d.sources[n][1]
            : ""),
      ),
      "",
    );
    if (r.args?.filter_column)
      report.push(
        title("筛选条件", "Filter") +
          " · " +
          plain(r.args.filter_column) +
          " = " +
          plain(r.args.filter_value),
        "",
      );
    if (d.metric === "search") {
      report.push(
        title("关键词", "Keyword") + " · " + plain(r.args?.query || ""),
        "",
        title("匹配行", "Matching lines") + " " + d.matched + " / " + d.scanned,
        "",
      );
      if (d.truncated)
        report.push(
          title("仅列出前 ", "Showing the first ") +
            d.rows.length +
            title(" 行", " matches"),
          "",
        );
    } else if (d.metric)
      report.push(
        title("纳入记录", "Included rows") +
          " " +
          d.matched +
          " / " +
          d.scanned +
          " · " +
          plain(d.columns.at(-1) || d.metric) +
          " = " +
          (d.total || "—"),
        "",
      );
    if (d.counts)
      report.push(
        ["added", "removed", "changed", "unchanged"]
          .map((k) => k + " " + (d.counts?.[k] || 0))
          .join(" · "),
        "",
      );
    report.push(
      format(d.columns),
      format(d.columns.map(() => "---")),
      ...d.rows.map(format),
      "",
    );
  }
  if (files.size)
    report.push(
      "## " + title("输入文件", "Sources"),
      "",
      ...Array.from(
        files,
        (name) =>
          "- " +
          plain(name) +
          (question.sheets?.[name] ? " · " + plain(question.sheets[name]) : ""),
      ),
      "",
    );
  return report.join("\n");
}
