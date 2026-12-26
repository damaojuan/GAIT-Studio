import { test, expect } from "@playwright/test";
test("workspace switch, bilingual composer and review navigation", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".aWelcome")).toBeVisible();
  await expect(page.locator(".graph")).toHaveCount(0);
  const box = page.locator("textarea");
  await box.fill("本地草稿");
  await page.locator(".language").click();
  await expect(box).toHaveValue("本地草稿");
  if (process.env.GAIT_TEST_WSL === "1") {
    test.setTimeout(90000);
    await expect(page.locator(".aMeta .valid")).toBeVisible({ timeout: 60000 });
  }
  await page.locator(".aSide").getByText("AppWorld", { exact: true }).click();
  if (process.env.GAIT_TEST_WSL === "1") {
    await page.getByTestId("world-0").click();
    await expect(page.locator(".aSuggestion span")).toContainText("Spotify");
  } else {
    await expect(page.locator(".aHint")).toContainText("AppWorld");
  }
  await expect(box).toHaveValue("");
  await box.fill("different workspace");
  await page.locator(".aSide button.isActive").waitFor();
  await page.locator(".aGroup button").filter({ hasText: "GAIT" }).click();
  await expect(box).toHaveValue("本地草稿");
  await page.getByLabel("Add context").click();
  await page.getByText("orders.csv", { exact: true }).click();
  await expect(box).toHaveValue(/orders\.csv/);
  await page.getByText("Task review", { exact: true }).click();
  await expect(page.locator(".rReview")).toBeVisible({ timeout: 10000 });
  await page.getByText("Back to agent").click();
  await expect(page.locator("textarea")).toBeVisible();
});
test("AppWorld shows the selected instruction and Tab inserts only an editable draft", async ({
  page,
}) => {
  const prompts = [
    { en: "Count my songs.", zh: "统计我的歌曲数量。" },
    { en: "List all my notes.", zh: "列出我的所有笔记。" },
    {},
  ];
  let turns = 0;
  await page.route("**/agent/options", (route) =>
    route.fulfill({
      json: {
        worlds: ["a", "b", "c"],
        models: ["test"],
        folders: { project: "GAIT" },
      },
    }),
  );
  await page.route("**/agent/worlds", (route) =>
    route.fulfill({ json: { a: prompts[0], b: prompts[1], c: {} } }),
  );
  await page.route("**/agent/worlds/*/instruction", (route) => {
    const task = route.request().url().split("/").at(-2)!;
    return route.fulfill({ json: prompts["abc".indexOf(task)] });
  });
  await page.route("**/agent/turn", (route) => {
    turns++;
    return route.abort();
  });
  await page.goto("/");
  const box = page.locator("textarea");
  const ghost = page.locator(".aSuggestion span");
  async function select(i: number) {
    await page.locator(".aCrumb").click();
    await page.getByTestId("world-" + i).click();
  }
  await expect(page.locator(".aMeta .valid")).toBeVisible();
  await expect(ghost).toHaveCount(0);
  await select(0);
  await expect(ghost).toHaveText(prompts[0].zh!);
  await expect(box).toBeFocused();
  await expect(box).toHaveValue("");
  await expect(page.locator(".aSend")).toBeDisabled();
  await page.keyboard.press("Shift+Tab");
  await expect(box).not.toBeFocused();
  await expect(box).toHaveValue("");
  await box.focus();
  await box.dispatchEvent("keydown", { key: "Tab", isComposing: true });
  await expect(box).toHaveValue("");
  await page.keyboard.press("Tab");
  await expect(ghost).toHaveCount(0);
  await expect(box).toHaveValue(prompts[0].zh!);
  await expect(box).toBeFocused();
  await page.keyboard.insertText("按专辑分组。");
  await expect(box).toHaveValue(prompts[0].zh + "按专辑分组。");
  await page.keyboard.press("Tab");
  await expect(box).not.toBeFocused();
  await select(1);
  await expect(ghost).toHaveText(prompts[1].zh!);
  await page.locator(".language").click();
  await expect(ghost).toHaveText(prompts[1].en!);
  await page.locator(".aSuggestion button").click();
  await expect(box).toHaveValue(prompts[1].en!);
  await box.fill("custom");
  await expect(ghost).toHaveCount(0);
  await box.clear();
  await expect(ghost).toHaveText(prompts[1].en!);
  await box.press("Escape");
  await expect(ghost).toHaveCount(0);
  await box.press("Tab");
  await expect(box).toHaveValue("");
  await select(2);
  await expect(box).toHaveAttribute("placeholder", /Describe a task/);
  await expect(ghost).toHaveCount(0);
  await select(0);
  await expect(box).toHaveValue(prompts[0].zh + "按专辑分组。");
  await expect(ghost).toHaveCount(0);
  expect(turns).toBe(0);
});

test("AppWorld keeps a separate DeepSeek preference and displays the executor receipt", async ({
  page,
}) => {
  const cloud = "deepseek-flash";
  const local = "qwen2.5:7b";
  await page.addInitScript(() =>
    localStorage.setItem("agent.model", "qwen2.5:7b"),
  );
  await page.route("**/agent/options", (route) =>
    route.fulfill({
      json: {
        models: [local],
        deepseek: cloud,
        worlds: ["demo"],
        folders: { project: "GAIT" },
      },
    }),
  );
  await page.route("**/agent/worlds/*/instruction", (route) =>
    route.fulfill({ json: { zh: "查看虚拟时间" } }),
  );
  const result = {
    id: "one",
    title: "demo",
    space: "world:demo",
    workspace: "world",
    model: cloud,
    status: "done",
    events: [
      { seq: 1, type: "user", text: "查看虚拟时间" },
      {
        seq: 2,
        type: "answer",
        text: "完成",
        model: cloud,
        calls: 3,
        tokens: 876,
      },
    ],
  };
  const received: string[] = [];
  await page.route("**/agent/turn", (route) => {
    received.push(route.request().postDataJSON().model);
    return route.fulfill({ json: result });
  });
  await page.route("**/agent/threads/one", (route) =>
    route.fulfill({ json: result }),
  );
  await page.goto("/");
  const model = page.locator(".aModel");
  await expect(model).toContainText(local);
  await page.locator(".aCrumb").click();
  await page.getByTestId("world-0").click();
  await expect(model).toContainText("DeepSeek Flash");
  await expect(page.locator(".aMeta .aCloud")).toContainText("按量计费");
  await model.click();
  await page.locator("dialog").getByText(local).click();
  await expect(page.locator(".aMeta")).toContainText("本地推理");
  await page.reload();
  await expect(model).toContainText(local);
  await model.click();
  await page.locator("dialog button.aCloud").click();
  await page.locator("textarea").fill("查看虚拟时间");
  expect(received).toEqual([]);
  await page.locator(".aSend").click();
  await expect(page.locator(".aReceipt")).toContainText(
    "DeepSeek Flash · 3 次调用 · 876 tokens",
  );
  expect(received).toEqual([cloud]);
  await page.locator(".language").click();
  await expect(page.locator(".aReceipt")).toContainText("3 calls");
  await page.locator(".aGroup button").filter({ hasText: "GAIT" }).click();
  await expect(model).toContainText(local);
  await expect(page.locator(".aMeta .aCloud")).toHaveCount(0);
});

test("real local model reads data and requests approval", async ({ page }) => {
  test.skip(process.env.GAIT_TEST_MODEL !== "1", "Requires a local chat model");
  test.setTimeout(150000);
  await page.goto("/");
  const box = page.locator("textarea");
  await box.fill(
    "请调用 csv 工具检查 orders.csv 有多少行数据？请用阿拉伯数字回答。",
  );
  await page.locator(".aSend").click();
  await expect(page.locator(".aAnswer")).toContainText(/(?:^|\D)30(?:$|\D)/, {
    timeout: 80000,
  });
  await expect(page.locator(".aAction")).not.toHaveCount(0);
  await page.locator(".aTop .icon").last().click();
  await page.screenshot({ path: "../outputs/agent-chat.png" });
  await page.locator(".aProof .icon").click();
  await box.fill(
    "请将刚才的行数统计结果写入 agent-test-report.md，使用 write 工具。",
  );
  await page.locator(".aSend").click();
  await expect(page.locator(".aReview")).toContainText("agent-test-report.md", {
    timeout: 55000,
  });
  await page.getByText("拒绝", { exact: true }).click();
  await expect(page.locator(".aStream")).toContainText("已拒绝");
  await page.reload();
  await expect(page.locator(".aStream")).toContainText("已拒绝");
});

test("free instruction reads AppWorld's virtual clock", async ({
  page,
  request,
}) => {
  test.skip(
    process.env.GAIT_TEST_WSL !== "1",
    "Requires isolated AppWorld and local model",
  );
  test.setTimeout(140000);
  await page.goto("/");
  await expect(page.locator(".aMeta .valid")).toBeVisible({ timeout: 60000 });
  await page.locator(".aSide").getByText("AppWorld", { exact: true }).click();
  await page.getByTestId("world-0").click();
  await page
    .locator("textarea")
    .fill(
      "请先查看 phone.get_current_date_and_time 的接口文档，再实际调用它，只返回虚拟应用里的当前日期，格式 YYYY-MM-DD。",
    );
  await page.locator(".aSend").click();
  await expect(page.locator(".aAnswer")).toBeVisible({ timeout: 75000 });
  const id = await page.evaluate(
    () =>
      JSON.parse(localStorage.getItem("agent.recent")!)[
        localStorage.getItem("agent.space")!
      ],
  );
  const thread = await (
    await request.get("/api/v1/agent/threads/" + id)
  ).json();
  const call = thread.events.find(
    (e: { state: string; args?: { action: string; api: string } }) =>
      e.state === "valid" &&
      e.args?.action === "call" &&
      e.args.api === "get_current_date_and_time",
  );
  expect(call).toBeTruthy();
  const date = JSON.parse(call.text).result.date;
  const expected = new Date(date + " 00:00:00 UTC").toISOString().slice(0, 10);
  await expect(page.locator(".aAnswer")).toContainText(expected);
});

test("slow model discovery does not present a configured model as offline", async ({
  page,
}) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/agent/options", async (route) => {
    await pending;
    await route.fulfill({
      json: {
        models: ["local"],
        folders: { project: "GAIT" },
        worlds: ["song"],
        deepseek: "deepseek-flash",
      },
    });
  });
  await page.route("**/agent/worlds", (route) =>
    route.fulfill({ json: { song: { zh: "找出 Spotify 歌曲" } } }),
  );
  await page.route("**/agent/worlds/*/instruction", (route) =>
    route.fulfill({ json: { zh: "找出 Spotify 歌曲" } }),
  );
  await page.goto("/");
  await expect(page.locator(".aMeta")).toContainText("正在检测");
  await page.locator(".aModel").click();
  await expect(page.getByRole("dialog")).toContainText("正在检测模型和工作区");
  await expect(page.getByRole("dialog")).not.toContainText("未配置");
  await page.keyboard.press("Escape");
  await page.locator(".aSide").getByText("AppWorld", { exact: true }).click();
  await expect(page.locator("dialog .aConnecting")).toBeVisible();
  release();
  await page.locator(".catalogItem").first().click();
  await expect(page.locator(".aSuggestion span")).toHaveText(
    "找出 Spotify 歌曲",
  );
  await expect(page.locator(".aModel")).toHaveText("DeepSeek Flash");
});
