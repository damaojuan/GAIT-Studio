import { test, expect } from "@playwright/test";

test("controller check is explicit and separate from a conversation", async ({
  page,
}) => {
  let count = 0,
    turns = 0;
  await page.route("**/agent/options", (route) =>
    route.fulfill({
      json: {
        models: ["planner"],
        folders: { project: "GAIT" },
        worlds: [],
        controller: true,
        controller_status: { status: "configured" },
      },
    }),
  );
  await page.route("**/agent/controller", (route) =>
    route.fulfill({ json: { status: count ? "ready" : "configured" } }),
  );
  await page.route("**/agent/turn", (route) => {
    turns++;
    return route.abort();
  });
  await page.route("**/agent/controller/check", (route) => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toEqual({});
    count++;
    return route.fulfill({
      json: {
        status: "ready",
        decision: {
          category: "pre_commit",
          allowed: ["PAUSE_AND_REFINE", "CONTINUE_MACRO"],
          source: "controller",
          action: "PAUSE_AND_REFINE",
          raw_action: "EXPAND_READ_VERIFY",
          prompt_tokens: 422,
          latency_ms: 755,
          scores: {
            CONTINUE_MACRO: 0.08,
            EXPAND_READ_VERIFY: 0.58,
            PAUSE_AND_REFINE: 0.33,
            COMPRESS_AND_FINISH: 0.01,
          },
        },
      },
    });
  });
  await page.goto("/");
  await expect(page.locator(".gBadge")).toContainText("待验证");
  await page.locator(".gBadge").click();
  expect(count).toBe(0);
  await page.getByRole("button", { name: "运行自检" }).click();
  await expect(page.locator(".gState")).toContainText("就绪");
  await expect(page.locator(".policyScore")).toHaveCount(4);
  await expect(page.locator(".policyScore.blocked")).toHaveCount(2);
  await expect(page.locator(".policyScore.chosen")).toContainText("暂停并细化");
  await expect(page.locator(".policyView")).toContainText("755 ms");
  await expect(page.locator(".gCount")).toContainText("7B × 0");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 375, height: 780 });
  await page.locator(".language").click();
  await page.locator(".gBadge").click();
  await expect(page.locator(".policyScore.chosen")).toContainText(
    "Pause and refine",
  );
  expect(
    await page
      .locator("dialog")
      .evaluate((d) => d.scrollWidth <= d.clientWidth + 1),
  ).toBeTruthy();
  expect(count).toBe(1);
  expect(turns).toBe(0);
});

test("no controller configured means rules, without model scores", async ({
  page,
}) => {
  await page.route("**/agent/options", (route) =>
    route.fulfill({
      json: {
        models: ["local"],
        folders: { project: "GAIT" },
        worlds: [],
        controller: false,
      },
    }),
  );
  await page.goto("/");
  await page.locator(".gBadge").click();
  await expect(page.locator(".gState")).toContainText("规则模式");
  await expect(page.locator(".gPanel")).toContainText(
    "agent-runtime.local.json",
  );
  await expect(page.locator(".policyScore")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "运行自检" })).toHaveCount(0);
});
