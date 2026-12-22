import { test, expect as baseExpect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
import { selectCrmOption } from "../utils/crm-select.ts";
const apiUrl = process.env.API_URL ?? "http://localhost:3000";
const expect = baseExpect.configure({ timeout: 25_000 });

test("pages deal tables, retains saved views and edits a cell with failure recovery", async ({
  page,
  request,
  testData,
  hostAdminData,
}, testInfo) => {
  test.setTimeout(180_000);
  const hostLogin = await request.post(`${apiUrl}/auth/login`, {
    data: { email: hostAdminData.user.email, password: hostAdminData.user.password },
  });
  expect(hostLogin.ok()).toBe(true);
  const host = (await hostLogin.json()) as { accessToken: string };
  expect(
    (
      await request.patch(`${apiUrl}/platform/tenants/${testData.tenant.id}/apps/crm`, {
        headers: { Authorization: `Bearer ${host.accessToken}` },
        data: { enabled: true },
      })
    ).ok()
  ).toBe(true);
  await page.goto(`/auth/login?tenant=${encodeURIComponent(testData.tenant.id)}`);
  await page.locator(selectors.auth.loginEmailInput).fill(testData.user.email);
  await page.locator(selectors.auth.loginPasswordInput).fill(testData.user.password);
  await page.locator(selectors.auth.loginSubmitButton).click();
  await page.waitForURL("**/dashboard");
  const headers = await page.evaluate(() => ({
    Authorization: `Bearer ${localStorage.getItem("accessToken")}`,
    "X-Workspace-Id": localStorage.getItem("corely-active-workspace") ?? "",
  }));
  const buyerResponse = await request.post(`${apiUrl}/customers`, {
    headers,
    data: { displayName: "Canal Books" },
  });
  expect(buyerResponse.ok()).toBe(true);
  const buyer = (await buyerResponse.json()) as { id: string };
  for (let index = 0; index < 27; index += 1) {
    const created = await request.post(`${apiUrl}/crm/deals`, {
      headers,
      data: {
        title: `Prospect ${String(index).padStart(2, "0")}`,
        partyId: buyer.id,
        amountCents: 50000,
        probability: 20,
      },
    });
    expect(created.ok(), `Deal fixture returned HTTP ${created.status()}`).toBe(true);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/crm/deals?view=list");
  await expect(page.getByRole("table", { name: "Deals", exact: true })).toBeVisible();
  await page.getByLabel("Search", { exact: true }).fill("Prospect");
  await selectCrmOption(page, page.getByLabel("Sort by", { exact: true }), "Title");
  await page.getByRole("button", { name: "Descending", exact: true }).click();
  await expect(page.getByRole("link", { name: "Prospect 00", exact: true })).toBeVisible();
  await page.getByRole("checkbox", { name: "Select this page", exact: true }).check();
  await expect(page.getByText("25 selected on this page", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Next page", exact: true }).click();
  await expect(page.getByRole("link", { name: "Prospect 26", exact: true })).toBeVisible();
  await expect(page.getByText("0 selected on this page", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Next page", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "First page", exact: true }).click();
  await expect(page.getByRole("link", { name: "Prospect 00", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Customize view", exact: true }).click();
  await page.getByText("Visible columns", { exact: true }).click();
  await page.getByRole("checkbox", { name: "Currency", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Currency", exact: true })).not.toBeChecked();
  await expect(page.getByRole("columnheader", { name: "Currency", exact: true })).toHaveCount(0);
  await page.getByLabel("View name", { exact: true }).fill("My queue");
  await page.getByRole("button", { name: "Save as new view", exact: true }).click();
  const viewSelector = page.getByLabel("Saved view", { exact: true });
  await expect(viewSelector).toContainText("My queue");
  await page.reload();
  await expect(page.getByLabel("Search", { exact: true })).toHaveValue("Prospect");
  await expect(page.getByRole("columnheader", { name: "Currency", exact: true })).toHaveCount(0);
  await selectCrmOption(page, viewSelector, "Current table");
  await expect(page.getByRole("columnheader", { name: "Currency", exact: true })).toBeVisible();
  await selectCrmOption(page, viewSelector, "My queue · Personal");
  await expect(page.getByRole("columnheader", { name: "Currency", exact: true })).toHaveCount(0);
  const edit = page.getByRole("button", { name: "Edit Title for Prospect 00", exact: true });
  await edit.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Prospect reviewed");
  await page.route(
    "**/crm/deals/*/edit-cell",
    async (route) => {
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          type: "urn:corely:conflict",
          code: "Common:Conflict",
          traceId: "synthetic-crm-table",
          title: "Conflict",
          detail: "Synthetic stale edit. Cancel and reopen.",
          status: 409,
        }),
      });
    },
    { times: 1 }
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Synthetic stale edit" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Prospect 00", exact: true })).toHaveCount(0);
  await page.getByRole("textbox", { name: "Title", exact: true }).press("Escape");
  await expect(edit).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Prospect reviewed");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  // Renamed record sorts onto the next page; the old title is gone and the new record is durable.
  await expect(
    page.getByRole("button", { name: "Edit Title for Prospect 00", exact: true })
  ).toHaveCount(0);
  await page.getByLabel("Search", { exact: true }).fill("Prospect reviewed");
  await expect(page.getByRole("link", { name: "Prospect reviewed", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Customize view", exact: true }).click();
  await page.getByLabel("View name", { exact: true }).fill("Team review");
  await page.getByRole("checkbox", { name: "Share with this organization", exact: true }).check();
  await page.getByRole("button", { name: "Save as new view", exact: true }).click();
  await expect(viewSelector).toContainText("Team review");
  await page.getByLabel("Search", { exact: true }).fill("Prospect");
  await expect(page).toHaveURL(/[?&]q=Prospect(?:&|$)/);
  await expect(page.getByRole("link", { name: "Prospect 01", exact: true })).toBeVisible();
  const updatedView = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/crm/deal-views") &&
      response.request().postDataJSON()?.expectedVersion > 0
  );
  await page.getByRole("button", { name: "Update view", exact: true }).click();
  const savedUpdate = await updatedView;
  expect(savedUpdate.ok()).toBe(true);
  expect(await savedUpdate.json()).toMatchObject({
    name: "Team review",
    state: { filters: { q: "Prospect" } },
  });
  await expect(page.getByRole("button", { name: "Update view", exact: true })).toBeEnabled();
  await page.reload();
  await expect(page.getByLabel("Search", { exact: true })).toHaveValue("Prospect");
  await expect(page.getByRole("link", { name: "Prospect 01", exact: true })).toBeVisible();
  const desktop = testInfo.outputPath("table-desktop.png");
  await page.screenshot({ path: desktop });
  await testInfo.attach("table-desktop", { path: desktop, contentType: "image/png" });
  let staleCursor = true;
  const boardPages = (url: URL) =>
    url.pathname.endsWith("/crm/deals") && url.searchParams.get("boardOrder") === "true";
  await page.route(boardPages, (route) => {
    const url = new URL(route.request().url());
    if (staleCursor && url.searchParams.has("cursor")) {
      return route.fulfill({ status: 400, json: { title: "Synthetic stale deal cursor" } });
    }
    url.searchParams.set("pageSize", "5");
    return route.continue({ url: url.toString() });
  });
  const boardToggle = page.getByTestId("crm-deals-view-board");
  await boardToggle.focus();
  await page.keyboard.press("Enter");
  const board = page.getByTestId("crm-deals-board");
  await expect(board).toBeVisible({ timeout: 25000 });
  await expect(page.getByLabel("Search", { exact: true })).toHaveValue("Prospect");
  await expect(viewSelector).toContainText("Team review");
  const column = page.getByTestId("crm-board-column-lead");
  const loadMore = page.getByRole("button", { name: "Load more", exact: true });
  await expect(column.getByTestId(/^crm-deal-kanban-card-/)).toHaveCount(5);
  await loadMore.click();
  const retryCursor = page.getByRole("button", { name: "Try again", exact: true });
  await expect(retryCursor).toBeVisible();
  staleCursor = false;
  await retryCursor.click();
  await loadMore.click();
  await expect(column.getByTestId(/^crm-deal-kanban-card-/)).toHaveCount(10);
  await page.unroute(boardPages);
  await page.getByLabel("Search", { exact: true }).fill("Prospect reviewed");
  await expect(column.getByTestId(/^crm-deal-kanban-card-/)).toHaveCount(1);
  await expect(column).toContainText("Prospect reviewed");
  await expect(page.getByTestId("crm-board-stage-count-lead")).toHaveText("1");
  await page.screenshot({ path: testInfo.outputPath("filtered-board-desktop.png") });
  const legacyTotals = (url: URL) =>
    url.pathname.endsWith("/crm/deals/board-totals") &&
    url.searchParams.get("q") === "No matching deal";
  await page.route(legacyTotals, (route) =>
    route.fulfill({ json: { stages: [{ stageId: "lead", count: 27, currencies: [] }] } })
  );
  await page.getByLabel("Search", { exact: true }).fill("No matching deal");
  await expect(page.getByText("No deals match the selected filters.")).toBeVisible();
  await expect(page.getByText("Board totals are unavailable.")).toBeVisible();
  await expect(page.getByTestId("crm-board-stage-count-lead")).toHaveCount(0);
  await page.unroute(legacyTotals);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: testInfo.outputPath("filtered-board-phone-empty.png") });
  await page.getByRole("button", { name: "Clear filters", exact: true }).click();
  await expect(viewSelector).toContainText("Current table");
  await selectCrmOption(page, viewSelector, "Team review · Shared");
  await expect(page.getByLabel("Search", { exact: true })).toHaveValue("Prospect");
  await page.getByTestId("crm-deals-view-list").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath("table-mobile-toolbar.png") });
  await page
    .getByTestId("crm-deals-list")
    .evaluate((element) => element.scrollIntoView({ block: "start" }));
  const mobile = testInfo.outputPath("table-mobile.png");
  await page.screenshot({ path: mobile });
  await testInfo.attach("table-mobile", { path: mobile, contentType: "image/png" });
  await page.reload();
  await expect(page.getByLabel("Saved view", { exact: true })).toContainText("Team review");
  const removedView = new URL(page.url()).searchParams.get("savedView") ?? "";
  expect(removedView).toBeTruthy();
  await page.getByRole("button", { name: "Customize view", exact: true }).click();
  const removeView = page.getByRole("button", { name: "Delete view", exact: true });
  await removeView.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(removeView).toBeFocused();
  await expect(viewSelector).toContainText("Team review");
  await removeView.click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(viewSelector).toContainText("Current table");
  await page.reload();
  await expect(page.getByLabel("Saved view", { exact: true })).toContainText("Current table");
  await page.goto(`/crm/deals?${new URLSearchParams({ view: "board", savedView: removedView })}`);
  await expect(page.getByLabel("Saved view", { exact: true })).toContainText(
    "Saved view unavailable"
  );
  for (const [locale, label] of [
    ["de", "Keine Deals entsprechen den ausgewählten Filtern."],
    ["vi", "Không có cơ hội phù hợp với bộ lọc đã chọn."],
  ]) {
    await page.goto(`/crm/deals?view=board&q=No+matching+deal&lang=${locale}`);
    await expect(page.getByText(label, { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(`filtered-board-phone-${locale}.png`) });
  }
});
