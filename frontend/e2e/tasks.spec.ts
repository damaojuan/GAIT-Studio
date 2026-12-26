import { test, expect, type Page } from "@playwright/test";
import type { Row, Thread } from "../src/agentData";

const files = ["一月.csv", "data/feb.csv"];
const model = "deepseek-flash";
const at = "2026-12-26T08:20:00.000Z";
const goal = "按渠道汇总两份订单并保存文件。";
const table = {
  columns: ["channel", "count", "sum(amount)"],
  rows: [
    ["store", "2", "12.6"],
    ["web", "3", "15.6"],
  ],
  metric: "sum",
  scanned: 5,
  matched: 5,
  total: "28.2",
  sources: { "一月.csv": [2, 2], "data/feb.csv": [3, 3] },
} as const;

function state(paused: boolean): Thread {
  const args = {
    action: "aggregate",
    paths: files,
    column: "amount",
    op: "sum",
    group_by: "channel",
  };
  const events: Row[] = [
    {
      type: "user",
      model,
      text: goal,
      files,
      seq: 1,
      at,
      plan: {
        phase: paused ? "finish" : "done",
        steps: [{ args, state: "valid", tries: 1, seq: 2 }],
      },
    },
    {
      type: "tool",
      args,
      seq: 2,
      side: "read",
      state: "valid",
      at,
      text: "verified",
      data: JSON.parse(JSON.stringify(table)),
    },
  ];
  if (paused)
    events.push({ type: "notice", seq: 3, text: "deepseek_rate", at });
  else
    events.push(
      {
        type: "tool",
        args: { action: "write", path: "result.csv", approved: true },
        seq: 3,
        text: "Saved",
        at,
        side: "write",
        state: "valid",
        file: { name: "result.csv", bytes: 18 },
      },
      {
        type: "answer",
        seq: 4,
        model,
        text: "总金额 28.20",
        at,
        calls: 3,
        tokens: 1430,
      },
    );
  return {
    id: "task",
    workspace: "local",
    space: "project",
    label: "GAIT",
    title: goal,
    model,
    events,
    status: paused ? "deepseek_rate" : "done",
    updated: at,
    pending: {},
    resume: paused ? 3 : null,
  };
}
async function prepare(page: Page) {
  let current: Thread | null = null,
    attempts = 0,
    reviewCount = 0,
    renewals = 0;
  const messages: Record<string, unknown>[] = [];
  const preview = {
    model,
    files,
    message: goal,
    max_calls: 6,
    expires_in: 300,
    ticket: "once-only-0123456789",
  };
  await page.route("**/agent/options", (route) =>
    route.fulfill({
      json: {
        models: ["local"],
        folders: { project: "GAIT" },
        worlds: [],
        picker: false,
        deepseek: model,
        file_models: {
          [model]: true,
          "deepseek-v4-pro": true,
          "gpt-5.4-mini": false,
        },
      },
    }),
  );
  await page.route("**/agent/files?*", (route) =>
    route.fulfill({ json: [...files, "other.md"] }),
  );
  await page.route("**/agent/threads", (route) =>
    route.fulfill({ json: current ? [current] : [] }),
  );
  await page.route("**/agent/threads/task", (route) =>
    route.fulfill({ json: current }),
  );
  await page.route("**/agent/cloud-preview", (route) => {
    reviewCount++;
    const input = route.request().postDataJSON();
    return route.fulfill({
      json: {
        ...preview,
        files: input.files,
        suggestions:
          input.message.includes("other.md") && !input.files?.length
            ? ["other.md"]
            : [],
        message: input.message,
        model: input.model,
      },
    });
  });
  await page.route("**/agent/turn", (route) => {
    attempts++;
    const input = route.request().postDataJSON();
    messages.push(input);
    current = state(true);
    return route.fulfill({ json: current });
  });
  await page.route("**/agent/threads/task/resume-preview", (route) => {
    renewals++;
    expect(route.request().postDataJSON()).toEqual({ seq: 3 });
    return route.fulfill({ json: { ...preview, ticket: "fresh-0123456789" } });
  });
  await page.route("**/agent/threads/task/resume", (route) => {
    messages.push(route.request().postDataJSON());
    current = state(false);
    return route.fulfill({ json: current });
  });
  await page.route("**/agent/threads/task/files/3", (route) =>
    route.fulfill({ status: 409, json: { detail: "changed" } }),
  );
  await page.goto("/");
  await expect(page.locator(".aModel")).toContainText("local");
  return { messages, counts: () => [reviewCount, attempts, renewals] };
}
async function selectCloud(page: Page) {
  await page.locator(".aModel").click();
  await expect(
    page.locator(".fileModel").filter({ hasText: "GPT-5.4 mini" }),
  ).toBeDisabled();
  await page
    .locator(".fileModel")
    .filter({ hasText: "DeepSeek Flash" })
    .click();
  await expect(page.locator(".aModel")).toContainText("DeepSeek Flash");
}
async function attach(page: Page) {
  await page.getByLabel("添加上下文").click();
  for (const name of files) {
    await page.getByLabel("搜索文件").fill(name);
    await page
      .getByRole("checkbox", { name: "选择 " + name, exact: true })
      .check();
  }
  await page.getByText("添加所选文件", { exact: true }).click();
  await expect(page.locator(".aBox .taskInputs b")).toHaveText(files);
}

test("select inputs, review a cloud turn, resume with fresh consent, export and verify", async ({
  page,
}) => {
  const { counts, messages } = await prepare(page);
  const input = page.locator("textarea");
  await attach(page);
  await expect(page.getByLabel("分步执行")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await input.fill(goal);
  await page.reload();
  await expect(page.locator(".aBox .taskInputs b")).toHaveText(files);
  await expect(input).toHaveValue(goal);
  await selectCloud(page);
  await input.press("Enter");
  const dialog = page.locator(".shareDialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".shareFiles li")).toHaveText(files);
  await expect(dialog).not.toContainText("other.md");
  await expect(dialog).toContainText("6 次");
  expect(counts()).toEqual([1, 0, 0]);
  await dialog.getByText("取消", { exact: true }).click();
  await expect(input).toHaveValue(goal);
  expect(counts()).toEqual([1, 0, 0]);
  await page.locator(".aSend").click();
  await dialog.getByRole("button", { name: "发送给 DeepSeek Flash" }).click();
  await expect(page.locator(".taskResume")).toBeVisible();
  expect(messages[0]).toMatchObject({
    files,
    model,
    message: goal,
    ticket: "once-only-0123456789",
    plan: true,
  });
  await page.locator(".taskResume button").click();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".shareFiles li")).toHaveText(files);
  expect(counts()).toEqual([2, 1, 1]);
  expect(messages).toHaveLength(1);
  await dialog.getByRole("button", { name: "发送给 DeepSeek Flash" }).click();
  await expect(page.locator(".taskReport")).toBeVisible();
  expect(messages[1]).toEqual({ seq: 3, ticket: "fresh-0123456789" });
  await expect(page.locator(".taskPlan")).toContainText("1 / 1");
  await page.locator(".taskPlan summary").click();
  await expect(page.locator(".taskPlan li")).toContainText("amount");
  await expect(page.locator(".taskResult tbody tr")).toHaveCount(2);
  await page.locator(".taskReceipt button").click();
  await expect(page.locator(".taskReceipt [role=alert]")).toBeVisible();
  await page.locator(".language").click();
  await expect(page.locator(".taskReport")).toContainText("Download report");
  await page.locator(".taskReuse").click();
  await expect(page.locator(".aBox .taskInputs b")).toHaveText(files);
  await expect(page.locator("textarea")).toHaveValue("");
  expect(counts()).toEqual([2, 1, 1]);
  for (const [selector, label] of [
    [".taskReport", "GAIT-2026-12-26-4.md"],
    [".taskResult button:has-text('CSV')", "summary-2.csv"],
  ]) {
    const waiting = page.waitForEvent("download");
    await page.locator(selector).click();
    const download = await waiting;
    expect(download.suggestedFilename()).toBe(label);
    const bytes = [];
    for await (const chunk of await download.createReadStream())
      bytes.push(chunk);
    const content = Buffer.concat(bytes).toString("utf8");
    expect(content).toContain("store");
    expect(content).toContain("15.6");
    expect(content).not.toContain("once-only");
  }
  expect(
    await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])),
  ).not.toMatch(/once-only-|fresh-0123/);
});

test("cloud-only instructions are explicit and the dialog fits narrow screens", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 720 });
  const { counts } = await prepare(page);
  await selectCloud(page);
  await page.locator("textarea").fill("写一段介绍");
  await page.locator(".aSend").click();
  await expect(page.locator(".noInputs")).toContainText("仅发送指令");
  await page.locator(".shareLine button").click();
  await expect(page.getByRole("checkbox")).toHaveCount(3);
  await page.getByRole("checkbox").first().check();
  await page.getByText("添加所选文件", { exact: true }).click();
  await page.locator(".aSend").click();
  await expect(page.locator(".shareFiles li")).toHaveText([files[0]]);
  await expect(page.locator(".shareActions button").last()).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
  await page.keyboard.press("Escape");
  await expect(page.locator(".shareDialog")).toHaveCount(0);
  expect(counts()).toEqual([2, 0, 0]);
});

test("a mentioned filename is only a suggestion until attached", async ({
  page,
}) => {
  const { counts } = await prepare(page);
  await selectCloud(page);
  await page.locator("textarea").fill("查一下 other.md");
  await page.locator(".aSend").click();
  await expect(page.locator(".noInputs")).toBeVisible();
  await page.locator(".shareSuggested button").click();
  await expect(page.locator(".aBox .taskInputs b")).toHaveText(["other.md"]);
  await page.locator(".aSend").click();
  await expect(page.locator(".shareFiles li")).toHaveText(["other.md"]);
  expect(counts()).toEqual([2, 0, 0]);
});

test("a different model is offered an editable draft instead of a silent retry", async ({
  page,
}) => {
  const { counts } = await prepare(page);
  await attach(page);
  await selectCloud(page);
  await page.locator("textarea").fill(goal);
  await page.locator(".aSend").click();
  await page
    .locator(".shareDialog")
    .getByRole("button", { name: "发送给 DeepSeek Flash" })
    .click();
  await expect(page.locator(".taskResume")).toBeVisible();
  await page.locator(".aModel").click();
  await page.getByRole("button", { name: "local", exact: true }).click();
  await page.getByText("填入草稿", { exact: true }).click();
  await expect(page.locator("textarea")).toHaveValue(goal);
  await expect(page.locator(".aBox .taskInputs b")).toHaveText(files);
  expect(counts()).toEqual([1, 1, 0]);
});
