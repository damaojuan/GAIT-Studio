import { useState, useEffect } from "react";
import { ChevronDown, Table2, Download, Copy, Check } from "lucide-react";
import { useText, num } from "./core";
import {
  cell,
  columns,
  collection,
  collectionCsv,
  columnText,
  downloadFile,
} from "./results";
import type { Row } from "./agentData";

const labels: Record<string, [string, string]> = {
  title: ["标题", "Title"],
  name: ["名称", "Name"],
  genre: ["流派", "Genre"],
  play_count: ["播放次数", "Plays"],
  rating: ["评分", "Rating"],
  song_id: ["歌曲 ID", "Song ID"],
  album_title: ["专辑", "Album"],
  like_count: ["点赞数", "Likes"],
  created_at: ["创建时间", "Created"],
  amount: ["金额", "Amount"],
};

export default function ResultTable({
  row,
  expanded = false,
}: {
  row: Row;
  expanded?: boolean;
}) {
  const t = useText();
  const [open, toggle] = useState(expanded);
  const [copied, copy] = useState<string | null>(null);
  const [error, fail] = useState(false);
  useEffect(() => {
    if (copied === null && !error) return;
    const id = setTimeout(() => {
      copy(null);
      fail(false);
    }, 2000);
    return () => clearTimeout(id);
  }, [copied, error]);
  const data = collection(row);
  if (!data) return null;
  const keys = columns(data),
    shown = data.items.length;
  const order = row.args?.params?.sort;
  const ranked = typeof order === "string" ? order.replace(/^[+-]/, "") : "";
  const max = ranked
    ? Math.max(
        0,
        ...data.items.map((r) =>
          typeof r[ranked] === "number" ? Number(r[ranked]) : 0,
        ),
      )
    : 0;
  const counts = Object.entries(data.source_counts);
  return (
    <section className="rResult">
      <div className="between">
        <button
          className="rToggle"
          aria-expanded={open}
          onClick={() => toggle(!open)}
        >
          <Table2 size={16} />
          <strong>{t("查询结果", "Results")}</strong>
          <span>{t(`已返回 ${shown} 行`, `${shown} returned`)}</span>
          <ChevronDown size={15} />
        </button>
        {shown > 0 && (
          <button
            className="rExport"
            title={t("导出已返回的行", "Export returned rows")}
            onClick={() =>
              downloadFile(
                "GAIT-results-" + row.seq + ".csv",
                "\ufeff" + collectionCsv(data),
                "text/csv;charset=utf-8",
              )
            }
          >
            <Download size={15} /> CSV
          </button>
        )}
      </div>
      {open && (
        <>
          <p className="rCounts">
            <span>
              {t("数据源", "Sources")} <b>{counts.length}</b>
            </span>
            <span>
              {t("去重后", "Unique")} <b>{num(data.unique)}</b>
            </span>
            <span>
              {t("符合条件", "Matched")} <b>{num(data.matched)}</b>
            </span>
          </p>
          {shown > 0 && (
            <div className="rTableScroll">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    {keys.map((k) => {
                      const label = Object.hasOwn(labels, k)
                        ? t(...labels[k])
                        : k.replaceAll("_", " ");
                      return (
                        <th key={k}>
                          <button
                            className="rColumnCopy"
                            title={t(
                              "复制列，用英文逗号分隔",
                              "Copy as a comma-separated list",
                            )}
                            aria-label={t(
                              "复制列 " + label,
                              "Copy column " + label,
                            )}
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(
                                  columnText(data, k),
                                );
                                fail(false);
                                copy(k);
                              } catch {
                                copy(null);
                                fail(true);
                              }
                            }}
                          >
                            {label}{" "}
                            {copied === k ? (
                              <Check size={13} />
                            ) : (
                              <Copy size={12} />
                            )}
                          </button>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((item, i) => (
                    <tr key={i}>
                      <td>{i + 1}</td>
                      {keys.map((k) => {
                        const value = Object.hasOwn(item, k) ? item[k] : null;
                        return (
                          <td key={k}>
                            {k === ranked &&
                            max > 0 &&
                            typeof value === "number" ? (
                              <span className="rMeasure">
                                <span>
                                  <i
                                    style={{
                                      width:
                                        Math.max(0, (value / max) * 100) + "%",
                                    }}
                                  />
                                </span>
                                {value.toLocaleString()}
                              </span>
                            ) : (
                              cell(value) || "—"
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {error && (
            <p className="rPartial" role="alert">
              {t(
                "剪贴板不可用，请手动选择复制或下载 CSV。",
                "Clipboard unavailable. Select the text or download the CSV.",
              )}
            </p>
          )}
          {copied !== null && (
            <span role="status" className="sr-only">
              {t("已复制此列", "Column copied")}
            </span>
          )}
          {shown < data.matched && (
            <p className="rPartial">
              {t(
                `共匹配 ${data.matched} 行，表格和 CSV 仅包含工具返回的 ${shown} 行。`,
                `Of ${data.matched} matches, the table and CSV include only the ${shown} returned rows.`,
              )}
            </p>
          )}
        </>
      )}
    </section>
  );
}
