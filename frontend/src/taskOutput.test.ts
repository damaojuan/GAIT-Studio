import { describe, it, expect } from "vitest";
import { markdownReport, tableCsv } from "./taskOutput";
import {
  progressText,
  taskProblem,
  type Thread,
  type Row,
  type TableResult,
} from "./agentData";

const data: TableResult = {
  columns: ["channel", "count", "sum(amount)"],
  rows: [
    ["=1+2", "1", "-2.50"],
    ["A|B", "1", "3.50"],
    ['"quoted", 或', "1", "10"],
  ],
  sources: { "part a.csv": [2, 2], "part_b.csv": [2, 1] },
  scanned: 4,
  matched: 3,
  metric: "sum",
  total: "11",
};
const base = { seq: 1, text: "", at: "2026-12-26T00:00:00Z" };
const user: Row = {
  ...base,
  type: "user",
  text: "合并订单。",
  files: ["part a.csv", "part_b.csv"],
};
const action: Row = {
  ...base,
  type: "tool",
  side: "read",
  seq: 2,
  state: "valid",
  text: "raw rows stay local",
  args: {
    action: "aggregate",
    paths: user.files,
    filter_column: "status",
    filter_value: "paid",
  },
  data,
};
const answer: Row = {
  ...base,
  type: "answer",
  seq: 3,
  text: "合计 11. <img src='never'> ![remote](https://example.invalid)",
};

describe("task exports", () => {
  it("quotes CSV without changing decimal strings, protects formulas and preserves UTF-8", () => {
    const csv = tableCsv(data);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('"\'=1+2","1","-2.50"');
    expect(csv).toContain('"""quoted"", 或"');
    expect(csv.split("\r\n")).toHaveLength(4);
    expect(tableCsv({ ...data, rows: [[" -1+2", "＠bad", "\t+1"]] })).toContain(
      '"\' -1+2","\'＠bad","\'\t+1"',
    );
  });
  it("exports only verified evidence with sources, totals and filters in both languages", () => {
    const stale: Row = {
      ...action,
      state: "invalidated",
      data: { ...data, rows: [["expired"]] },
      args: { path: "wrong.csv" },
    };
    const report = markdownReport([user, stale, action, answer], false);
    expect(report).toContain("# 任务报告");
    expect(report).toContain("status = paid");
    expect(report).toContain("3 / 4");
    expect(report).toContain("sum\\(amount\\) = 11");
    expect(report).toContain("A\\|B");
    expect(report).toContain("part\\_b.csv");
    expect(report).not.toMatch(/wrong.csv|raw rows|expired|!\[remote|<img/);
    const en = markdownReport([user, action, answer], true);
    expect(en).toContain("## Sources");
    expect(en).toContain("## Summary table");
    expect(en).toContain("## Findings");
    expect(markdownReport([user, action], false)).toBe("");
  });
  it("quotes each diff line, including CR separators and embedded HTML", () => {
    const diff = {
      ...action,
      args: { action: "compare", paths: ["a.md", "b.md"] },
      data: {
        same: false,
        added: 1,
        removed: 1,
        diff: "-old\r+new\r\n<script>",
      },
    };
    const report = markdownReport([user, diff, answer], true);
    expect(report).toContain("    -old\n    +new\n    <script>");
    expect(report).toContain("## Document changes");
  });
});

describe("live task activity", () => {
  const zh = (a: string) => a;
  const en = (a: string, b?: string) => b || a;
  const running: Thread = {
    id: "task",
    space: "project",
    title: "Task",
    label: "GAIT",
    updated: base.at,
    pending: {},
    status: "running",
    workspace: "local",
    model: "deepseek-flash",
    requests_used: 2,
    events: [{ ...user, plan: { steps: [], phase: "finish" } }],
  };
  it("distinguishes a local tool from a response and reports the current grant", () => {
    expect(progressText(zh, running)).toContain("第 2 个请求");
    expect(progressText(en, running)).toContain("Request 2");
    const tool = { ...action, state: "running" };
    expect(
      progressText(zh, { ...running, events: [...running.events, tool] }),
    ).toContain("本机工具");
    expect(
      progressText(zh, { ...running, events: [...running.events, tool] }),
    ).not.toContain("DeepSeek");
  });
  it("retains the row number in corrections", () => {
    const error = "CSV line 13 has a different column count.";
    expect(taskProblem(zh, error)).toContain("第 13 行");
    expect(taskProblem(en, error)).toBe(error);
  });
});
