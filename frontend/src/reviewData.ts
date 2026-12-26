import {
  busy,
  modelName,
  spaceName,
  stateName,
  toolName,
  type Locales,
  type Row,
  type Summary,
  type Thread,
} from "./agentData";

export const problem = (row: Row) =>
  ["failed", "invalidated", "unknown"].includes(row.state || "");
export const toolsFor = (r: Thread) =>
  r.events.filter((e) => e.type === "tool");
export const instructions = (r: Thread) =>
  r.events.filter((e) => e.type === "user");

export function peers(record: Summary, all: Summary[]) {
  if (!record.match || busy(record.status) || record.status === "approval")
    return [];
  return all.filter(
    (other) =>
      other.id !== record.id &&
      other.match === record.match &&
      other.space === record.space &&
      !busy(other.status) &&
      other.status !== "approval",
  );
}

// Preserve the instruction that actually precedes each tool, including user steering.
export function turnAt(r: Thread, seq?: number): Thread {
  const prompts = instructions(r);
  if (prompts.length < 2) return r;
  const selected = prompts.find((p) => p.seq === seq) ?? prompts.at(-1)!;
  const next = prompts.find((p) => p.seq > selected.seq);
  const events = r.events.filter(
    (e) => e.seq >= selected.seq && (!next || e.seq < next.seq),
  );
  const answer = events.find((e) => e.type === "answer");
  const notice = events.find((e) => e.type === "notice");
  return {
    ...r,
    events,
    match: null,
    title: selected.text,
    model: answer?.model || selected.model || r.model,
    updated: next ? events.at(-1)?.at || selected.at : r.updated,
    calls: answer?.calls ?? (next ? undefined : r.calls),
    tokens: answer?.tokens ?? (next ? undefined : r.tokens),
    status: next ? (answer ? "done" : notice?.text || "continued") : r.status,
    issues: events.filter((e) => e.type === "tool" && problem(e)).length,
  };
}

// Compare the actual inputs again before displaying a newly refreshed pair.
export function sameTask(a: Thread, b: Thread) {
  const left = instructions(a),
    right = instructions(b);
  return (
    a.id !== b.id &&
    a.space === b.space &&
    left.length === 1 &&
    right.length === 1 &&
    left[0].text === right[0].text &&
    peers(a, [b]).length === 1
  );
}

export function guidance(t: Locales, r: Row) {
  if (r.state === "unknown" && !r.args?.approved && r.side !== "write")
    return t(
      "这一步的执行结果无法确认，请先检查目标状态。",
      "This outcome is unknown. Inspect the target first.",
    );
  if (r.state === "unknown")
    return t(
      "写入结果尚未确认。请先回读目标，再决定是否重试。",
      "Check the target before retrying an unconfirmed write.",
    );
  if (r.state === "invalidated")
    return t(
      "目标版本发生变化，需重新读取再确认。",
      "The target changed. Read the new version before approval.",
    );
  if (
    r.text.startsWith("Unknown app") ||
    r.text.startsWith("Invalid API") ||
    r.text.startsWith("Schema unavailable") ||
    r.text.startsWith("AppWorld rejected")
  ) {
    return t(
      "AppWorld 拒绝了调用。请先查询可用接口，再核对接口名和参数。",
      "AppWorld rejected this call. List the available APIs and check the name and parameters.",
    );
  }
  if (r.text.includes("page cap") || r.text.includes("150 unique IDs"))
    return t(
      "查询超出批量读取上限，请缩小数据范围。",
      "The batch read limit was reached. Narrow the selection.",
    );
  if (r.text.includes("privacy filter"))
    return t(
      "隐私过滤器阻止了这次读取。",
      "The privacy filter blocked this read.",
    );
  return t(
    "这一步没有获得可用结果。展开步骤查看工具返回。",
    "This step returned no usable result. Expand it to check the tool response.",
  );
}

export function reviewText(t: Locales, r: Thread) {
  const text = [
    "GAIT · " + t("任务复盘", "Task review"),
    spaceName(r),
    r.updated,
    "",
  ];
  for (const e of r.events) {
    if (e.type === "user") {
      text.push(
        t("指令", "Instruction") + " · " + modelName(e.model || r.model),
        e.text,
        "",
      );
    } else if (e.type === "answer") {
      text.push(
        t("模型回答", "Model response") + " · " + modelName(e.model || r.model),
        e.text,
      );
      if (e.calls)
        text.push(
          t("模型调用", "Model calls") +
            " " +
            e.calls +
            " · " +
            (e.tokens ?? "—") +
            " tokens",
        );
      text.push("");
    } else if (e.type === "tool") {
      const name = [e.args?.app, e.args?.api].filter(Boolean).join(".");
      text.push(
        ["#" + e.seq, toolName(t, e), name, stateName(t, e.state || "")]
          .filter(Boolean)
          .join(" · "),
      );
      if (e.decision)
        text.push(
          "GAIT · " +
            t(e.decision.category) +
            " → " +
            t(e.decision.action) +
            " (" +
            e.decision.source +
            ")",
        );
      if (problem(e)) text.push(guidance(t, e));
    } else if (e.type === "notice") text.push(stateName(t, e.text));
  }
  return text.join("\r\n");
}
