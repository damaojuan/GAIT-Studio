import { test, expect, type Page, type Download } from "@playwright/test";
import { readFile } from "node:fs/promises";

async function textOf(download: Download) {
  const buffer = await readFile(await download.path());
  return buffer.toString("utf-8").replace(/^\ufeff/, "");
}

const prompt = "找出 Spotify 中播放最多的两首 EDM 歌曲。";
const at = "2026-12-20T06:00:00Z";
const base = {
  space: "world:music",
  workspace: "world",
  label: "music",
  title: prompt,
  status: "done",
  updated: at,
  match: "music-digest",
  expired: true,
  pending: {},
};
const user = { seq: 1, type: "user", text: prompt, at };
const collection = {
  items: [
    { title: "Sky", play_count: 44 },
    { title: "River", play_count: 20 },
  ],
  unique: 18,
  matched: 5,
  source_counts: { library: 12, albums: 10 },
};
const threads = [
  {
    ...base,
    id: "good",
    model: "deepseek-flash",
    calls: 3,
    tokens: 222,
    events: [
      user,
      {
        seq: 2,
        type: "tool",
        at,
        state: "valid",
        args: {
          action: "collect",
          app: "spotify",
          api: "show_song",
          params: { sort: "-play_count", data: "hidden param" },
        },
        text: JSON.stringify(collection),
      },
      {
        seq: 3,
        type: "answer",
        text: "Sky, River",
        at,
        model: "deepseek-flash",
        calls: 3,
        tokens: 222,
      },
    ],
  },
  {
    ...base,
    id: "bad",
    model: "qwen2.5:7b",
    issues: 1,
    events: [
      user,
      {
        seq: 2,
        type: "tool",
        at,
        state: "failed",
        args: { action: "call", app: "spotify", api: "unknown_method" },
        text: "Invalid API raw diagnostic",
      },
      { seq: 3, type: "answer", at, text: "没有取得歌曲。" },
    ],
  },
  {
    ...base,
    id: "many",
    space: "project",
    workspace: "local",
    label: "GAIT",
    model: "qwen2.5:7b",
    expired: false,
    title: "first question",
    match: null,
    events: [
      { ...user, text: "first question" },
      { seq: 2, at, type: "answer", text: "one answer", calls: 2, tokens: 31 },
      { seq: 3, at, type: "user", text: "another question" },
      {
        seq: 4,
        at,
        type: "answer",
        text: "second answer",
        calls: 1,
        tokens: 50,
      },
    ],
  },
];
async function setup(page: Page, empty = false) {
  const posted: string[] = [];
  await page.route("**/api/v1/agent/**", (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname.split("/agent/")[1];
    if (req.method() !== "GET") {
      posted.push(path);
      return route.abort();
    }
    if (path === "threads")
      return route.fulfill({
        json: empty ? [] : threads.map(({ events, pending, ...item }) => item),
      });
    if (path.startsWith("threads/")) {
      const item = threads.find((t) => t.id === path.split("/")[1]);
      return item
        ? route.fulfill({ json: item })
        : route.fulfill({ status: 404 });
    }
    if (path === "options")
      return route.fulfill({
        json: {
          worlds: ["music", "money", "notes"],
          folders: { project: "GAIT" },
          models: ["qwen2.5:7b"],
          deepseek: "deepseek-flash",
        },
      });
    const catalog: Record<string, { en: string; zh: string }> = {
      music: { en: "Find my two most played Spotify songs.", zh: prompt },
      money: { en: "Read Venmo history", zh: "查看 Venmo 记录" },
      notes: { en: "Search Simple Note", zh: "搜索全部笔记" },
    };
    if (path === "worlds") return route.fulfill({ json: catalog });
    if (path.endsWith("/instruction"))
      return route.fulfill({ json: catalog[path.split("/")[1]] });
    return route.abort();
  });
  return posted;
}
test("paired review inspects failed tools and exports evidence without raw calls", async ({
  page,
}) => {
  const sent = await setup(page);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: (text: string) => {
          (window as any).copiedForTest = text;
          return Promise.resolve();
        },
      },
    }),
  );
  await page.goto("/overview");
  await expect(page.locator(".rEntry")).toHaveCount(3);
  await page.getByLabel("筛选会话").selectOption("paired");
  await expect(page.locator(".rEntry")).toHaveCount(2);
  await expect(page.locator(".rResult tbody tr")).toHaveCount(2);
  await expect(page.locator(".rPartial")).toContainText("共匹配 5 行");
  await page.getByRole("button", { name: "复制列 标题" }).click();
  expect(await page.evaluate(() => (window as any).copiedForTest)).toBe(
    "Sky, River",
  );
  const csv = page.waitForEvent("download");
  await page.locator(".rExport").click();
  expect(await textOf(await csv)).toBe(
    '"title","play_count"\r\n"Sky","44"\r\n"River","20"',
  );
  await page.getByLabel("筛选会话").selectOption("issues");
  await expect(page.locator(".rEntry")).toHaveCount(1);
  await expect(page.locator(".rProblem")).toContainText("unknown_method");
  await page.locator(".rProblem").click();
  await expect(page.locator(".rStep[open]")).toContainText("raw diagnostic");
  await page.getByRole("button", { name: "对比执行" }).click();
  await expect(page.locator(".rAttempt")).toHaveCount(2);
  await expect(page.locator(".rAttempt").first()).toContainText(
    "AppWorld 拒绝了调用",
  );
  await expect(page.locator(".rAttempt").first()).toContainText(
    "spotify · unknown_method",
  );
  await expect(page.locator(".rAttempt").first()).toContainText("已完成写入0");
  await expect(page.locator(".rAttempt").last()).toContainText("Sky, River");
  await expect(page).toHaveURL(/overview\/bad\?compare=good$/);
  await page.reload();
  await expect(page.locator(".rAttempt")).toHaveCount(2);
  await page.getByLabel("导出对比").click();
  const file = page.waitForEvent("download");
  await page.getByRole("button", { name: "下载文本" }).click();
  const report = await textOf(await file);
  expect(report).toContain("qwen2.5:7b");
  expect(report).toContain("DeepSeek Flash");
  expect(report).not.toMatch(/raw diagnostic|hidden param|source_counts/);
  await page.locator(".rAttempt").last().getByText("打开会话").click();
  await expect(page.locator(".aStream")).toContainText("Sky, River");
  await expect(page.locator(".aCompose")).toContainText("会话只读");
  await page.locator(".openReview").click();
  await expect(page).toHaveURL(/overview\/good$/);
  await page.getByRole("button", { name: "复用指令" }).click();
  await expect(page.locator("textarea")).toHaveValue(prompt);
  await expect(page.locator(".aModel")).toHaveText("DeepSeek Flash");
  await page.reload();
  await expect(page.locator("textarea")).toHaveValue(prompt);
  expect(sent).toEqual([]);
});
test("review an earlier instruction and protect unsent drafts", async ({
  page,
}) => {
  const sent = await setup(page);
  await page.goto("/");
  await page.locator("textarea").fill("keep this");
  await page.locator(".aBottom a").click();
  const search = page.getByLabel("搜索任务");
  await search.fill("no such task");
  await expect(page.locator(".rEmpty")).toContainText("没有匹配");
  await search.fill("first GAIT");
  await expect(page.locator(".rEntry")).toHaveCount(1);
  await expect(page.locator(".rAnswer")).toContainText("second answer");
  await page.getByLabel("切换指令").selectOption("1");
  await expect(page.locator(".rAnswer")).toContainText("one answer");
  await expect(page.locator(".rMetrics dd").last()).toHaveText("31");
  const reuse = page.getByRole("button", { name: "复用指令" });
  await reuse.click();
  await page.getByRole("button", { name: "保留草稿" }).click();
  await expect(page.locator("dialog")).toHaveCount(0);
  expect(
    await page.evaluate(
      () => JSON.parse(sessionStorage.getItem("agent.drafts")!)["project/"],
    ),
  ).toBe("keep this");
  await reuse.click();
  await page.getByRole("button", { name: "替换草稿" }).click();
  await expect(page.locator("textarea")).toHaveValue("first question");
  await expect(page.locator(".aModel")).toHaveText("qwen2.5:7b");
  expect(sent).toEqual([]);
});
test("empty history and unavailable link never show a different attempt", async ({
  page,
}) => {
  const sent = await setup(page, true);
  await page.goto("/overview");
  await expect(page.locator(".rEmpty")).toContainText("还没有执行记录");
  await page.getByText("开始会话").click();
  await expect(page.locator(".aWelcome")).toBeVisible();
  await page.unrouteAll();
  await setup(page);
  const queried: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("/threads/")) queried.push(req.url());
  });
  await page.goto("/overview/good?compare=many");
  await expect(page.locator(".rNotice")).toContainText("对比已不可用");
  await expect(page.locator(".rAttempt")).toHaveCount(0);
  expect(queried.some((url) => url.endsWith("/many"))).toBe(false);
  await page.goto("/overview/nonexistent");
  await expect(page.locator(".rEmpty")).toContainText("找不到这条会话");
  await expect(page.locator(".rDetail")).toHaveCount(0);
  await page.getByText("返回任务列表").click();
  await expect(page.locator(".rDetail")).toBeVisible();
  expect(sent).toEqual([]);
});
test("search AppWorld in either language and use Enter then Tab without starting a run", async ({
  page,
}) => {
  const sent = await setup(page);
  await page.goto("/");
  await page.locator(".aCrumb").click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("button", { name: "Simple Note", exact: true })
    .click();
  await expect(dialog.locator(".catalogItem")).toHaveCount(1);
  await expect(dialog.locator(".catalogItem")).toContainText("搜索全部笔记");
  await dialog.getByRole("button", { name: "全部", exact: true }).click();
  const field = dialog.getByLabel("搜索工作区和任务");
  await field.fill("played music");
  await expect(dialog.locator(".catalogItem")).toHaveCount(1);
  await field.press("Enter");
  await expect(page.locator(".aSuggestion span")).toHaveText(prompt);
  await expect(page.locator("textarea")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("textarea")).toHaveValue(prompt);
  expect(sent).toEqual([]);
});
test("mobile review and comparison fit a narrow viewport in English dark mode", async ({
  page,
}) => {
  await setup(page);
  await page.setViewportSize({ width: 375, height: 780 });
  await page.goto("/overview");
  await page.locator(".language").click();
  await page.getByLabel("Toggle theme").click();
  await expect(page.locator(".rBody")).not.toBeVisible();
  await page.locator(".rEntry").first().click();
  await expect(page.locator(".rEntries")).not.toBeVisible();
  await expect(page.locator(".rDetail")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
  await page.getByText("Compare runs").click();
  await expect(page.locator(".rAttempt")).toHaveCount(2);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(375);
  await page.locator(".rBack").click();
  await expect(page.locator(".rList")).toBeVisible();
});

test("inspect a real local CSV and export per-column counts without sending a prompt", async ({
  page,
}) => {
  const posted: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST") posted.push(new URL(req.url()).pathname);
  });
  await page.goto("/");
  await page.getByLabel("添加上下文").click();
  await page.getByLabel("搜索文件").fill("orders.csv");
  await page.getByRole("button", { name: "预览统计" }).click();
  await expect(page.locator(".csvCaption").first()).toContainText(
    "30 行 · 5 列",
  );
  await expect(page.locator(".csvPreview tbody tr")).toHaveCount(8);
  await expect(page.locator(".csvRanks li").first()).toContainText("ORD-001");
  await page.getByLabel("选择统计列").selectOption("1");
  await expect(page.locator(".csvRanks li")).toHaveCount(3);
  await expect(page.locator(".csvRanks li").first()).toContainText("18");
  const output = page.waitForEvent("download");
  await page.getByText("导出频次").click();
  const lines = (await textOf(await output)).split("\r\n");
  expect(lines[0]).toBe('"status","出现次数"');
  expect(
    lines
      .slice(1)
      .map((line) => Number(line.split(",")[1].replaceAll('"', "")))
      .reduce((a, b) => a + b, 0),
  ).toBe(30);
  await page.setViewportSize({ width: 375, height: 820 });
  expect(
    await page
      .locator("dialog")
      .evaluate((dialog) => dialog.scrollWidth - dialog.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.getByText("引用此文件").click();
  await expect(page.locator("textarea")).toHaveValue(/@orders\.csv/);
  expect(posted).toEqual([
    "/api/v1/agent/csv-preview",
    "/api/v1/agent/csv-preview",
  ]);
});

test("The review header keeps navigation, title and controls clear on all sizes", async ({
  page,
}) => {
  await setup(page);
  await page.goto("/overview/good?compare=bad");
  await page.locator(".language").click();
  await expect(page.locator(".rAttempt")).toHaveCount(2);
  for (const width of [
    1150, 1121, 1120, 1080, 1024, 992, 890, 820, 768, 761, 760, 412, 390, 320,
  ]) {
    await page.setViewportSize({ width, height: 880 });
    const issues = await page.locator(".rHeader").evaluate((header) => {
      const rect = (s: string) =>
        header.querySelector(s)!.getBoundingClientRect();
      const brand = rect(".rIdentity strong"),
        back = rect(".backToChat"),
        tools = rect(".tools");
      return [
        brand.right > tools.left,
        back.right > brand.left,
        tools.right > innerWidth,
        back.left < 0,
        document.documentElement.scrollWidth > innerWidth,
      ];
    });
    expect(issues.some(Boolean), "navigation at width " + width).toBe(false);
  }
});
test("pending changes can be found and opened without approving them", async ({
  page,
}) => {
  const sent = await setup(page);
  const waiting = {
    ...threads[2],
    status: "approval",
    title: "Review file",
    id: "review",
    events: [
      { ...user, text: "Review file" },
      {
        seq: 2,
        type: "tool",
        at,
        state: "approval",
        args: { action: "write", path: "note.md" },
        text: "",
      },
    ],
    pending: { seq: 2, path: "note.md", diff: "+proposed text" },
  };
  await page.route("**/agent/threads", (route) =>
    route.fulfill({ json: [threads[0], waiting] }),
  );
  await page.route("**/agent/threads/review", (route) =>
    route.fulfill({ json: waiting }),
  );
  await page.goto("/overview");
  await page.getByLabel("筛选会话").selectOption("approval");
  await expect(page.locator(".rEntry")).toHaveCount(1);
  await expect(page.getByText("复用指令")).toHaveCount(0);
  await page.getByText("查看待批准操作").click();
  await expect(page.locator(".aReview")).toContainText("+proposed text");
  expect(sent).toEqual([]);
});
