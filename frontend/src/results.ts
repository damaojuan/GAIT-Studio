import type { Row } from "./agentData";

export type Collection = {
  items: Record<string, unknown>[];
  source_counts: Record<string, number>;
  unique: number;
  matched: number;
};

const object = (value: unknown) =>
  !!value && typeof value === "object" && !Array.isArray(value);
const count = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

// Only display real, complete tool payloads. Never infer rows from the model's prose.
export function collection(row: Row): Collection | null {
  if (
    row.args?.action !== "collect" ||
    row.state !== "valid" ||
    row.type !== "tool"
  )
    return null;
  try {
    const data = JSON.parse(row.text);
    if (
      object(data) &&
      count(data.unique) &&
      count(data.matched) &&
      data.unique >= data.matched &&
      Array.isArray(data.items) &&
      data.items.length <= data.matched &&
      data.items.every(object) &&
      object(data.source_counts) &&
      Object.values(data.source_counts).every(count)
    )
      return data;
  } catch {
    /* Truncated tool results remain available in the inspector. */
  }
  return null;
}

export function columns(data: Collection) {
  return Array.from(new Set(data.items.flatMap((item) => Object.keys(item))));
}
export function cell(value: unknown) {
  if (value == null) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}
function quoted(value: unknown, allowDecimals: boolean) {
  let text = cell(value);
  // CSV opened by a spreadsheet must treat untrusted titles as text.
  if (
    typeof value !== "number" &&
    !(allowDecimals && /^-\d+(?:\.\d+)?$/.test(text)) &&
    /^(?:[\t\r\n]|\s*[=+\-@＝＋－＠])/.test(text)
  )
    text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
// Keep commas and quotes inside a single value when copying a list of titles.
export function columnText(data: Collection, key: string) {
  return data.items
    .map((row) => {
      const value = cell(Object.hasOwn(row, key) ? row[key] : null);
      return /[",\r\n]/.test(value)
        ? '"' + value.replaceAll('"', '""') + '"'
        : value;
    })
    .join(", ");
}
export function collectionCsv(data: Collection) {
  const keys = columns(data);
  return rowsCsv([
    keys,
    ...data.items.map((item) =>
      keys.map((k) => (Object.hasOwn(item, k) ? item[k] : null)),
    ),
  ]);
}
export function rowsCsv(rows: unknown[][], allowDecimals = false) {
  return rows
    .map((row) => row.map((cell) => quoted(cell, allowDecimals)).join(","))
    .join("\r\n");
}
export function downloadFile(name: string, data: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function frequencies(
  row: Row,
): { rows: number; column: string; counts: [string, number][] } | null {
  if (
    row.type !== "tool" ||
    row.state !== "valid" ||
    row.args?.action !== "csv" ||
    !row.args?.query
  )
    return null;
  try {
    const payload = JSON.parse(row.text);
    if (
      payload.column !== row.args.query ||
      !count(payload.rows) ||
      !Array.isArray(payload.counts) ||
      !payload.counts.length ||
      payload.counts.length > 60
    )
      return null;
    let sum = 0;
    const labels = new Set<string>();
    for (const pair of payload.counts) {
      if (
        !Array.isArray(pair) ||
        pair.length !== 2 ||
        typeof pair[0] !== "string" ||
        !pair[0].trim() ||
        labels.has(pair[0]) ||
        !count(pair[1]) ||
        !pair[1]
      )
        return null;
      labels.add(pair[0]);
      sum += pair[1];
    }
    if (sum <= payload.rows) return payload;
  } catch {
    // Truncated or unstructured responses remain readable as plain text.
  }
  return null;
}
