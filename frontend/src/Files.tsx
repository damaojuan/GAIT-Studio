import { PreviewPane } from "./Native";
import { useState, useRef, useEffect } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ChartNoAxesColumn,
  Download,
  FileText,
  FileSpreadsheet,
  LoaderCircle,
  Plus,
  Search,
} from "lucide-react";
import { api, num, useText, type S } from "./core";
import { Button } from "./ui";
import { downloadFile, rowsCsv } from "./results";
import "./files.css";

type FileProps = {
  space: string;
  choose: (path: string) => void;
  attached: string[];
  sheets: Record<string, string>;
  attach: (paths: string[], sheets?: Record<string, string>) => void;
};

export function Frequencies({ top }: { top: [string, number][] }) {
  const highest = Math.max(1, ...top.map(([, value]) => value));
  return (
    <ol className="csvRanks">
      {top.map(([label, count], index) => (
        <li key={index}>
          <span title={label}>{label}</span>
          <i>
            <b style={{ width: (100 * count) / highest + "%" }} />
          </i>
          <strong>{num(count)}</strong>
        </li>
      ))}
    </ol>
  );
}

function Preview({
  space,
  path,
  choose,
  back,
}: Pick<FileProps, "space" | "choose"> & { path: string; back: () => void }) {
  const t = useText();
  const [column, setColumn] = useState(0);
  const result = useQuery({
    queryKey: ["csv-preview", space, path, column],
    queryFn: () =>
      api<S["CsvPreview"]>("agent/csv-preview", {
        space,
        path,
        column,
      } satisfies S["CsvRequest"]),
    placeholderData: keepPreviousData,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const data = result.data;
  const name = (i: number) => data?.headers[i] || t("未命名列", "Untitled");
  const stats = data?.numeric;
  const table = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const wrap = table.current;
    const header = wrap?.querySelector<HTMLElement>("th[aria-selected=true]");
    if (!wrap || !header) return;
    const cell = header.getBoundingClientRect(),
      area = wrap.getBoundingClientRect();
    if (cell.left < area.left || cell.right > area.right)
      wrap.scrollLeft += cell.left - area.left - (area.width - cell.width) / 2;
  }, [column, data?.column]);
  const top = data?.top || [];
  function download() {
    if (!data || result.isFetching) return;
    const file = path
      .split("/")
      .at(-1)!
      .replace(/\.csv$/i, "");
    downloadFile(
      file + "-col-" + (data.column + 1) + "-counts.csv",
      "\ufeff" + rowsCsv([[name(data.column), t("出现次数", "Count")], ...top]),
      "text/csv;charset=utf-8",
    );
  }
  return (
    <div className="csvPreview">
      <div className="between wrap">
        <button onClick={back} className="backCase">
          <ArrowLeft size={16} />
          {t("文件列表", "All files")}
        </button>
        <Button onClick={() => choose(path)} variant="primary">
          <Plus />
          {t("引用此文件", "Reference file")}
        </Button>
      </div>
      <div className="csvFile">
        <FileSpreadsheet size={18} />
        <b>{path}</b>
      </div>
      {result.isError ? (
        <p role="alert">
          {t(
            "无法安全预览。请检查文件权限、敏感字段、编码和列数。",
            "Unable to preview. Check access, sensitive fields, encoding and the column count.",
          )}
        </p>
      ) : !data ? (
        <div className="center">
          <LoaderCircle className="animate-spin" />
          {t("正在读取…", "Loading…")}
        </div>
      ) : (
        <>
          <div className="csvCaption between wrap">
            <b>
              {t(
                num(data.rows) + " 行 · " + data.headers.length + " 列",
                num(data.rows) + " rows · " + data.headers.length + " columns",
              )}
            </b>
            <span>
              {t(
                "仅在本机处理 · 预览前 " + data.sample.length + " 行",
                "Local only · Previewing first " + data.sample.length + " rows",
              )}
            </span>
          </div>
          <div className="rTableScroll" ref={table} tabIndex={0}>
            <table aria-label={t("CSV 数据预览", "CSV preview")}>
              <thead>
                <tr>
                  <th>#</th>
                  {data.headers.map((_, i) => (
                    <th key={i} aria-selected={i === column}>
                      <button onClick={() => setColumn(i)}>{name(i)}</button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.sample.map((row, i) => (
                  <tr key={i}>
                    <td>{i + 1}</td>
                    {data.headers.map((_, j) => (
                      <td key={j} aria-selected={column === j} title={row[j]}>
                        {row[j] || "—"}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="between wrap csvTools">
            <label>
              {t("全表统计", "Full table")}
              <select
                aria-label={t("选择统计列", "Select column")}
                value={column}
                onChange={(e) => setColumn(Number(e.target.value))}
              >
                {data.headers.map((_, i) => (
                  <option key={i} value={i}>
                    {i + 1} · {name(i)}
                  </option>
                ))}
              </select>
            </label>
            {top.length > 0 && (
              <button
                className="rExport"
                disabled={result.isFetching}
                onClick={download}
              >
                <Download size={15} />
                {t("导出频次", "Export counts")}
              </button>
            )}
          </div>
          {result.isFetching ? (
            <div className="center">
              <LoaderCircle size={17} className="animate-spin" />
            </div>
          ) : (
            <div>
              <dl className="csvStats">
                {[
                  [t("不同值", "Distinct"), num(data.distinct)],
                  [t("空值", "Missing"), num(data.blank)],
                  ...(stats
                    ? [
                        [t("最小值", "Min"), stats.minimum],
                        [t("平均值", "Mean"), stats.mean],
                        [t("最大值", "Max"), stats.maximum],
                      ]
                    : []),
                ].map(([key, value]) => (
                  <div key={key}>
                    <dt>{key}</dt>
                    <dd title={value}>
                      {key === t("平均值", "Mean") &&
                      value.length > 9 &&
                      Math.abs(Number(value)) < 1e8
                        ? Number(Number(value).toPrecision(6)).toString()
                        : value}
                    </dd>
                  </div>
                ))}
              </dl>
              {top.length > 0 && (
                <>
                  <p className="csvCaption">
                    {t(
                      "按出现次数排序，忽略空值。图表和导出包含前 " +
                        top.length +
                        " 种取值。",
                      "Ranked by frequency, excluding blanks. Chart and export include the top " +
                        top.length +
                        " values.",
                    )}
                  </p>
                  <Frequencies top={top} />
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
export default function Files({
  space,
  choose,
  attached,
  attach,
  sheets,
}: FileProps) {
  const [picked, setPicked] = useState<string[]>(attached);
  const toggle = (path: string) =>
    setPicked((list) =>
      list.includes(path)
        ? list.filter((name) => name !== path)
        : list.length < 8
          ? [...list, path]
          : list,
    );
  const t = useText(),
    [filter, set] = useState(""),
    [preview, view] = useState("");
  const paths = useQuery({
    queryKey: ["files", space],
    queryFn: () =>
      api<string[]>("agent/files?space=" + encodeURIComponent(space)),
    staleTime: 0,
  });
  const matches =
    paths.data?.filter((p) =>
      p.toLowerCase().includes(filter.toLowerCase().trim()),
    ) || [];
  if (preview && /\.(docx|pdf|xlsx)$/i.test(preview)) {
    return (
      <PreviewPane
        path={preview}
        key={preview}
        space={space}
        initial={sheets[preview]}
        back={() => view("")}
        attach={(sheet) => {
          if (picked.length >= 8 && !picked.includes(preview)) {
            view("");
            return;
          }
          attach(
            picked.includes(preview) ? picked : [...picked, preview],
            sheet ? { ...sheets, [preview]: sheet } : sheets,
          );
        }}
      />
    );
  }
  if (preview)
    return (
      <Preview
        key={preview}
        path={preview}
        space={space}
        choose={(path) => {
          if (!picked.length) choose(path);
          else if (picked.includes(path) || picked.length < 8)
            attach(picked.includes(path) ? picked : [...picked, path]);
          else view("");
        }}
        back={() => view("")}
      />
    );
  return (
    <>
      <div className="rSearch">
        <Search size={16} />
        <input
          autoFocus
          placeholder={t(
            "搜索当前目录的文本文件",
            "Find text files in this folder",
          )}
          aria-label={t("搜索文件", "Search files")}
          value={filter}
          onChange={(e) => set(e.target.value)}
        />
      </div>
      <div className="taskPickInfo">
        <span>
          {t(
            "勾选多份文件一起处理，按选择顺序比较。",
            "Check files to work across them in selection order.",
          )}
        </span>
        <strong>{picked.length} / 8</strong>
      </div>
      <div className="aChoices">
        {matches.map((p) => {
          const csv = /\.csv$/i.test(p),
            office = /\.(docx|pdf|xlsx)$/i.test(p),
            Icon = csv || /\.xlsx$/i.test(p) ? FileSpreadsheet : FileText;
          return (
            <div key={p} className="fileRow">
              <input
                type="checkbox"
                aria-label={t("选择 ", "Select ") + p}
                checked={picked.includes(p)}
                disabled={picked.length >= 8 && !picked.includes(p)}
                onChange={() => toggle(p)}
              />
              <button
                className="pickName"
                onClick={() => (picked.length ? toggle(p) : choose(p))}
              >
                <Icon size={16} />
                {p}
              </button>
              {(csv || office) && (
                <button onClick={() => view(p)} className="fileStats" title={p}>
                  <ChartNoAxesColumn size={16} />
                  {csv ? t("预览统计", "Inspect CSV") : t("预览", "Preview")}
                </button>
              )}
            </div>
          );
        })}
        {paths.isLoading ? (
          <p>{t("正在读取…", "Loading…")}</p>
        ) : paths.isError ? (
          <p>{t("文件列表不可用", "File list unavailable")}</p>
        ) : (
          !matches.length && <p>{t("没有匹配的文件", "No matching files")}</p>
        )}
      </div>
      {(picked.length > 0 || attached.length > 0) && (
        <div className="taskPickBar">
          <div>
            {picked.map((name, i) => (
              <button key={name} title={name} onClick={() => toggle(name)}>
                {i + 1} · {name.split("/").at(-1)} ×
              </button>
            ))}
          </div>
          <Button variant="primary" onClick={() => attach(picked)}>
            {picked.length
              ? t("添加所选文件", "Attach files")
              : t("移除选择", "Clear selection")}
          </Button>
        </div>
      )}
    </>
  );
}
