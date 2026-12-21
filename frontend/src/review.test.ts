import { describe, expect, it } from "vitest";
import type { Row, Thread } from "./agentData";
import { matchesSearch, hasIssue, shortStatus } from "./agentData";
import { peers, sameTask, turnAt, reviewText } from "./reviewData";
import {
  collection,
  collectionCsv,
  columnText,
  rowsCsv,
  frequencies,
} from "./results";

const t = (zh: string, en?: string) => en || zh;
const at = "2026-12-20T03:23:01Z";
const task: Thread = {
  id: "one",
  title: "Music",
  space: "world:1",
  workspace: "world",
  label: "1",
  status: "done",
  model: "deepseek-flash",
  updated: at,
  pending: { diff: "original proposal" },
  match: "same",
  events: [
    { seq: 1, at, type: "user", text: "Music list", model: "example" },
    {
      seq: 2,
      at,
      type: "tool",
      state: "failed",
      text: "Invalid API raw return",
      args: {
        action: "call",
        api: "miss",
        app: "music",
        path: "private path",
        params: { data: "internal parameter" },
      },
    },
    {
      seq: 3,
      at,
      type: "answer",
      text: "No usable result",
      calls: 3,
      tokens: 48,
      model: "example",
    },
  ],
};
describe("Comparing and reviewing actual conversations", () => {
  it("limits comparisons to separate completed attempts of the same task", () => {
    const two = { ...task, id: "two" };
    expect(
      peers(task, [
        task,
        two,
        { ...task, id: "three", status: "approval" },
        { ...task, id: "four", status: "running" },
        { ...task, id: "five", space: "world:other" },
        { ...task, id: "six", match: null },
      ]),
    ).toEqual([two]);
    expect(peers({ ...task, status: "applying" }, [two])).toEqual([]);
    expect(sameTask(task, two)).toBe(true);
    expect(
      sameTask(task, {
        ...two,
        events: [{ ...task.events[0], text: "Music list extended" }],
      }),
    ).toBe(false);
    expect(
      sameTask(task, { ...two, events: [...two.events, two.events[0]] }),
    ).toBe(false);
  });
  it("separates answers, costs and errors when reviewing a follow-up", () => {
    const multi = {
      ...task,
      events: [
        ...task.events,
        { seq: 4, at, type: "user", text: "Second" },
        {
          seq: 5,
          at,
          type: "answer",
          text: "Second answer",
          tokens: 25,
          calls: 1,
        },
      ],
    };
    const old = turnAt(multi, 1),
      current = turnAt(multi);
    expect(old.events).toHaveLength(3);
    expect(old.calls).toBe(3);
    expect(old.model).toBe("example");
    expect(hasIssue(old)).toBe(true);
    expect(shortStatus(t, old)).toBe("Issues");
    expect(current.events).toHaveLength(2);
    expect(current.tokens).toBe(25);
    expect(current.status).toBe("done");
    expect(hasIssue(current)).toBe(false);
    expect(
      turnAt({ ...multi, events: multi.events.filter((x) => x.seq !== 3) }, 1)
        .status,
    ).toBe("continued");
  });
  it("exports selected fields, excluding action payloads, diffs and raw tool output", () => {
    const result = reviewText(t, task);
    expect(result).toContain("Music list");
    expect(result).toContain("music.miss");
    expect(result).toContain("No usable result");
    expect(result).not.toMatch(
      /internal parameter|private path|raw return|original proposal/,
    );
  });
  it("allows multi-term search across title, model, and environment", () => {
    expect(matchesSearch(task, "  FLASH   AppWorld  Music ")).toBe(true);
    expect(matchesSearch(task, "  local other ")).toBe(false);
  });
});

const data = {
  source_counts: { a: 5, b: 3 },
  unique: 7,
  matched: 4,
  items: [
    { title: '"Hello", there', plays: 3 },
    { title: "=name", likes: 1 },
  ],
};
const tool: Row = {
  type: "tool",
  seq: 8,
  at,
  state: "valid",
  args: { action: "collect" },
  text: JSON.stringify(data),
};
describe("Real tool rows", () => {
  it("does not infer data from model text, invalidated, inconsistent or truncated results", () => {
    expect(collection(tool)).toEqual(data);
    for (const extra of [
      { type: "answer" },
      { state: "failed" },
      { state: "invalidated" },
      { args: { action: "call" } },
      { text: tool.text.slice(0, -3) },
      { text: JSON.stringify({ ...data, matched: 1 }) },
      { text: JSON.stringify({ ...data, unique: 3 }) },
      { text: JSON.stringify({ ...data, items: [null] }) },
      { text: JSON.stringify({ ...data, source_counts: { a: -1 } }) },
    ])
      expect(collection({ ...tool, ...extra })).toBeNull();
  });
  it("exports only returned rows, quotes cells and blocks spreadsheet formulas", () => {
    const csv = collectionCsv(data);
    expect(csv.split("\r\n")).toEqual([
      '"title","plays","likes"',
      '"""Hello"", there","3",""',
      '"\'=name","","1"',
    ]);
    expect(rowsCsv([[" @link", "\tcmd", "＋1", "-1", -3, null, "a\nb"]])).toBe(
      '"\' @link","\'\tcmd","\'＋1","\'-1","-3","","a\nb"',
    );
    expect(columnText(data, "title")).toBe('"""Hello"", there", =name');
    expect(columnText(data, "likes")).toBe(", 1");
  });
});

it("only charts complete tool counts from the requested CSV column", () => {
  const data = {
    rows: 30,
    column: "status",
    counts: [
      ["shipped", 18],
      ["pending", 8],
      ["returned", 4],
    ],
  };
  const row: Row = {
    seq: 1,
    at,
    type: "tool",
    state: "valid",
    args: { action: "csv", query: "status" },
    text: JSON.stringify(data),
  };
  expect(frequencies(row)).toEqual(data);
  for (const patch of [
    { type: "answer" },
    { state: "failed" },
    { text: row.text.slice(0, -1) },
    { text: JSON.stringify({ ...data, rows: 24 }) },
    { text: JSON.stringify({ ...data, column: "amount" }) },
  ]) {
    expect(frequencies({ ...row, ...patch })).toBeNull();
  }
});
