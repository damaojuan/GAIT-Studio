import { test, expect, type Page } from "@playwright/test";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const shot = async (page: Page, name: string) => {
  if (process.env.GAIT_TOOL_SHOTS)
    await page.screenshot({
      path: process.env.GAIT_TOOL_SHOTS + "/_ui-" + name + ".png",
    });
};
async function launch(page: Page, title: string) {
  await button(page, "本地工具").click();
  await page.locator(".toolCards button").filter({ hasText: title }).click();
}
async function empty(page: Page) {
  await page.route("**/agent/options", (r) =>
    r.fulfill({
      json: {
        models: [],
        folders: { project: "GAIT" },
        worlds: [],
        picker: false,
        file_models: {},
      },
    }),
  );
  await page.route("**/agent/threads", (r) => r.fulfill({ json: [] }));
  await page.goto("/");
}
test("tools remain available without a model, in both languages and on narrow screens", async ({
  page,
}) => {
  await empty(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await button(page, "本地工具").click();
  await expect(page.locator(".toolCards button")).toHaveCount(8);
  await shot(page, "tool-mobile");
  await page.keyboard.press("Escape");
  await button(page, "中文 / English").click();
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const visible = await page.locator(".aBar").evaluate((el) => {
      const box = el.getBoundingClientRect();
      return Array.from(el.querySelectorAll("button")).every((button) => {
        const r = button.getBoundingClientRect();
        return (
          r.width === 0 || (r.left >= box.left - 2 && r.right <= box.right + 2)
        );
      });
    });
    expect(visible).toBe(true);
  }
  await button(page, "Local tools").click();
  await page
    .locator(".toolCards button")
    .filter({ hasText: "Run Python" })
    .click();
  await expect(page.locator(".localCode")).toBeVisible();
  await expect(button(page, "Review operation")).toBeDisabled();
  await page.locator(".localCode").fill("sum(range(5))");
  await expect(button(page, "Review operation")).toBeEnabled();
  await shot(page, "tool-mobile-py");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
});

test("a selected sheet is preserved in the cloud confirmation without starting a task", async ({
  page,
}) => {
  let sends = 0;
  await page.route("**/agent/options", (r) =>
    r.fulfill({
      json: {
        models: ["local"],
        folders: { project: "GAIT" },
        worlds: [],
        picker: false,
        file_models: { "deepseek-flash": true },
      },
    }),
  );
  await page.route("**/agent/threads", (r) => r.fulfill({ json: [] }));
  await page.route("**/agent/files?*", (r) =>
    r.fulfill({ json: ["input.xlsx"] }),
  );
  await page.route("**/agent/document-preview", (r) =>
    r.fulfill({
      json: {
        sheet: r.request().postDataJSON().sheet || "First",
        sheets: ["First", "Orders"],
        headers: ["price"],
        sample: [["6"]],
        rows: 1,
        start: 0,
      },
    }),
  );
  await page.route("**/agent/turn", (r) => {
    sends++;
    return r.abort();
  });
  await page.route("**/agent/cloud-preview", (r) => {
    const body = r.request().postDataJSON();
    expect(body.sheets).toEqual({ "input.xlsx": "Orders" });
    return r.fulfill({
      json: { ...body, max_calls: 6, expires_in: 300, ticket: "test" },
    });
  });
  await page.addInitScript(() =>
    localStorage.setItem("agent.model", "deepseek-flash"),
  );
  await page.goto("/");
  await button(page, "添加上下文").click();
  await button(page, "预览").click();
  await page.locator(".nativePreview select").selectOption("Orders");
  await button(page, "添加到对话").click();
  await expect(page.locator(".taskInputs")).toContainText("Orders");
  await page.locator(".aInput textarea").fill("汇总 price");
  await page.locator(".aInput textarea").press("Enter");
  await expect(page.locator(".shareFiles")).toContainText(
    "input.xlsx · Orders",
  );
  expect(sends).toBe(0);
});

test.describe("real disposable local workspace", () => {
  test.skip(
    process.env.GAIT_TOOL_FIXTURES !== "1",
    "dedicated temporary fixture server only",
  );
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await expect(button(page, "本地工具")).toBeEnabled();
  });
  test("aggregate the second worksheet, verify all downloads and keep a draft", async ({
    page,
  }) => {
    await page.locator(".aInput textarea").fill("保留草稿");
    await button(page, "本地工具").click();
    await shot(page, "tool-palette");
    await page
      .locator(".toolCards button")
      .filter({ hasText: "汇总表格" })
      .click();
    await page
      .locator(".localPaths button")
      .filter({ hasText: "工作簿.xlsx" })
      .click();
    await page.locator(".toolSheet select").selectOption("订单");
    await expect(page.locator(".toolSheet select option:checked")).toHaveText(
      "订单",
    );
    await page.getByLabel("数值列").fill("金额");
    await page.getByLabel(/分组列/).fill("城市");
    await shot(page, "tool-excel");
    await button(page, "开始处理").click();
    await expect(page.locator(".taskResult")).toContainText("37.5", {
      timeout: 15000,
    });
    await expect(page.locator(".taskResult")).toContainText(
      "工作簿.xlsx · 订单",
    );
    for (const [title, ext] of [
      ["Excel", "xlsx"],
      ["Word", "docx"],
      ["PDF", "pdf"],
    ]) {
      const downloaded = page.waitForEvent("download");
      await button(page, "下载 " + title).click();
      const file = await downloaded;
      expect(file.suggestedFilename()).toMatch(new RegExp("\\." + ext + "$"));
      expect(await file.failure()).toBeNull();
      if (process.env.GAIT_TOOL_EXPORTS)
        await file.saveAs(process.env.GAIT_TOOL_EXPORTS + "/report." + ext);
    }
    await shot(page, "tool-summary");
    await page.locator(".aNav.new").first().click();
    await expect(page.locator(".aInput textarea")).toHaveValue("保留草稿");
  });
  test("run a Python snippet only after approval", async ({ page }) => {
    await launch(page, "运行 Python");
    await page.locator(".localCode").fill("print(sum(i*i for i in range(8)))");
    await button(page, "预览并确认").click();
    await expect(page.locator(".nativeReview")).toContainText("sum");
    await expect(page.locator(".nativeResult")).toHaveCount(0);
    await shot(page, "tool-approve");
    await button(page, "批准这一次").click();
    await expect(page.locator(".nativeResult > pre")).toHaveText("140", {
      timeout: 13000,
    });
    await shot(page, "tool-complete");
  });
  test("inspect an offline page in a real independent browser", async ({
    page,
  }) => {
    await launch(page, "读取网页");
    await button(page, "本地 HTML").click();
    await page
      .locator(".localPaths button")
      .filter({ hasText: "课程.html" })
      .click();
    await page.getByLabel(/查找文字/).fill("星期三");
    await button(page, "预览并确认").click();
    await button(page, "批准这一次").click();
    await expect(page.locator(".nativeResult > pre")).toContainText("星期三", {
      timeout: 18000,
    });
    await expect(page.locator(".nativeResult > pre")).not.toContainText(
      "星期一",
    );
  });
  test("approve document conversion, preview PDF and reject an organization", async ({
    page,
  }) => {
    await launch(page, "转换文档");
    await page
      .locator(".localPaths button")
      .filter({ hasText: "进度.docx" })
      .click();
    await button(page, "预览并确认").click();
    await expect(page.locator(".nativeReview")).toContainText("项目进度");
    await button(page, "批准这一次").click();
    await expect(page.locator(".taskReceipt")).toContainText("进度.pdf", {
      timeout: 15000,
    });
    await button(page, "添加上下文").click();
    await page
      .locator(".fileRow")
      .filter({ hasText: "进度.pdf" })
      .getByText("预览")
      .click();
    await expect(page.locator(".nativePreview pre")).toContainText("项目进度", {
      timeout: 8000,
    });
    await page.keyboard.press("Escape");
    await launch(page, "整理文件");
    await page
      .locator(".localPaths button")
      .filter({ hasText: "进度.pdf" })
      .click();
    await button(page, "预览并确认").click();
    await expect(page.locator(".nativeReview")).toContainText(
      "整理/文档/进度.pdf",
    );
    await button(page, "拒绝").click();
    await expect(page.locator(".nativeReview")).toHaveCount(0);
  });
});
