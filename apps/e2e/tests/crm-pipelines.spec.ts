import { test, expect as baseExpect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
import { selectCrmOption } from "../utils/crm-select.ts";

const apiUrl = process.env.API_URL ?? "http://localhost:3000";
const expect = baseExpect.configure({ timeout: 25_000 });
test.use({ actionTimeout: 25000 });

test("configures a named pipeline and retires a stage without losing its deal", async ({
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
  const enabled = await request.patch(`${apiUrl}/platform/tenants/${testData.tenant.id}/apps/crm`, {
    headers: { Authorization: `Bearer ${host.accessToken}` },
    data: { enabled: true },
  });
  expect(enabled.ok()).toBe(true);

  await page.goto(`/auth/login?tenant=${encodeURIComponent(testData.tenant.id)}`);
  await page.locator(selectors.auth.loginEmailInput).fill(testData.user.email);
  await page.locator(selectors.auth.loginPasswordInput).fill(testData.user.password);
  await page.locator(selectors.auth.loginSubmitButton).click();
  await page.waitForURL("**/dashboard");
  await page.goto("/crm/deals");
  const pipelineSelector = page.getByLabel("Pipeline", { exact: true });
  await expect(pipelineSelector).toHaveText("Default pipeline", {
    timeout: 20_000,
  });

  const headers = await page.evaluate(() => ({
    Authorization: `Bearer ${localStorage.getItem("accessToken")}`,
    "X-Workspace-Id": localStorage.getItem("corely-active-workspace") ?? "",
  }));
  const customer = await request.post(`${apiUrl}/customers`, {
    headers,
    data: { displayName: "Canal Books" },
  });
  expect(customer.ok()).toBe(true);
  const { id: partyId } = (await customer.json()) as { id: string };
  const legacy = await request.post(`${apiUrl}/crm/deals`, {
    headers,
    data: { title: "Existing default deal", partyId },
  });
  expect(legacy.ok()).toBe(true);
  const { id: legacyId } = (await legacy.json()) as { id: string };
  await page.reload();
  await expect(page.getByText("Existing default deal")).toBeVisible();

  await page.getByRole("button", { name: "New pipeline", exact: true }).click();
  let dialog = page.getByRole("dialog", { name: "New pipeline" });
  await dialog.getByLabel("Pipeline name").fill("Retail partnerships");
  await dialog.getByRole("textbox", { name: "Stage name" }).fill("Discovery");
  await dialog.getByLabel("Color (hex)").fill("#2563eb");
  await dialog.getByLabel("Probability (%)").fill("20");
  await dialog.getByRole("button", { name: "Add stage" }).click();
  await dialog.getByRole("textbox", { name: "Stage name" }).nth(1).fill("Review");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(pipelineSelector).toHaveText("Retail partnerships");
  await expect(page.getByText("Existing default deal")).toHaveCount(0);

  const pipelineId = new URL(page.url()).searchParams.get("pipeline")!;
  expect(pipelineId).toBeTruthy();
  const pipelineResponse = await request.get(`${apiUrl}/crm/pipelines/${pipelineId}`, { headers });
  expect(pipelineResponse.ok()).toBe(true);
  const pipelineStages = (await pipelineResponse.json()) as {
    stages: Array<{ id: string; name: string }>;
  };
  const reviewStageId = pipelineStages.stages.find((stage) => stage.name === "Review")?.id;
  expect(reviewStageId).toBeTruthy();
  const named = await request.post(`${apiUrl}/crm/deals`, {
    headers,
    data: { title: "Canal Books renewal", partyId, pipelineId },
  });
  expect(named.ok()).toBe(true);
  const deal = (await named.json()) as { id: string; stageId: string; version: number };
  await page.reload();
  await page.getByTestId("crm-deals-view-board").click();
  await expect(
    page.getByTestId(`crm-board-column-${deal.stageId}`).getByText("Canal Books renewal")
  ).toBeVisible();
  const card = page.getByTestId(`crm-deal-kanban-card-${deal.id}`);
  const handle = card.getByRole("button", { name: "Drag deal", exact: true });
  await handle.focus();
  await handle.press("Space");
  await expect(page.getByTestId("crm-deal-drag-overlay")).toBeVisible();
  await expect(
    page.getByTestId("crm-deal-drag-overlay").locator('button:enabled,[href],[tabindex="0"]')
  ).toHaveCount(0);
  await handle.press("Escape");
  await expect(page.getByTestId("crm-deal-drag-overlay")).toHaveCount(0);
  await handle.press("Space");
  await expect(page.getByTestId("crm-deal-drag-overlay")).toBeVisible();
  await handle.press("ArrowRight");
  await expect(page.getByRole("status")).toContainText(
    `was moved over droppable area ${reviewStageId}.`
  );
  await handle.press("Space");
  const checkMove = async () => {
    const response = await request.get(`${apiUrl}/crm/deals/${deal.id}`, { headers });
    return (await response.json()) as { stageId: string; version: number };
  };
  await expect.poll(async () => (await checkMove()).stageId).not.toBe(deal.stageId);
  const reviewStage = (await checkMove()).stageId;
  await expect(
    page.getByTestId(`crm-board-column-${reviewStage}`).getByText("Canal Books renewal")
  ).toBeVisible();

  const target = page.getByTestId(`crm-board-column-${deal.stageId}`);
  const from = await handle.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) {
    throw new Error("Missing drag source or destination");
  }
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 12, from.y + 12, { steps: 4 });
  await page.mouse.move(to.x + 24, to.y + 40, { steps: 16 });
  await page.mouse.up();
  await expect.poll(async () => (await checkMove()).stageId).toBe(deal.stageId);
  deal.version = (await checkMove()).version;
  await expect(page.getByTestId(`crm-deal-kanban-card-${deal.id}`)).toHaveCount(1);

  const nextDeal = await request.post(`${apiUrl}/crm/deals`, {
    headers,
    data: { title: "Adjacent deal", partyId, pipelineId },
  });
  expect(nextDeal.ok()).toBe(true);
  const { id: nextDealId } = (await nextDeal.json()) as { id: string };
  await page.reload();
  const cards = target.getByTestId(/^crm-deal-kanban-card-/);
  await expect(cards).toHaveCount(2);
  const firstCardId = await cards.first().getAttribute("data-testid");
  const secondCardId = await cards.last().getAttribute("data-testid");
  if (!firstCardId || !secondCardId) {
    throw new Error("Missing board cards");
  }
  const firstHandle = target.getByTestId(firstCardId).getByRole("button", { name: "Drag deal" });
  const firstDealId = firstCardId.replace("crm-deal-kanban-card-", "");
  const secondDealId = secondCardId.replace("crm-deal-kanban-card-", "");
  await firstHandle.focus();
  await firstHandle.press("Space");
  await expect(
    page.getByText(`was moved over droppable area ${firstDealId}.`, { exact: false })
  ).toHaveCount(1);
  await firstHandle.press("ArrowDown");
  await expect(
    page.getByText(`was moved over droppable area ${secondDealId}.`, { exact: false })
  ).toHaveCount(1);
  await firstHandle.press("Space");
  await expect(cards.first()).toHaveAttribute("data-testid", secondCardId);
  await expect(cards.last()).toHaveAttribute("data-testid", firstCardId);
  await expect(cards.last().getByRole("button", { name: "Drag deal", exact: true })).toBeEnabled();
  deal.version = (await checkMove()).version;
  await page.reload();
  await expect(cards.first()).toHaveAttribute("data-testid", secondCardId);
  await expect(cards.last()).toHaveAttribute("data-testid", firstCardId);

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByTestId("crm-deal-drag-overlay")).toHaveCount(0);
  const desktopShot = testInfo.outputPath("desktop-pipeline-board.png");
  await page.screenshot({ path: desktopShot });
  await testInfo.attach("desktop-pipeline-board", { path: desktopShot, contentType: "image/png" });

  await page.getByTestId(`crm-board-add-deal-${deal.stageId}`).click();
  await expect(page.getByTestId("crm-deal-stage")).toHaveText("Discovery");
  expect(new URL(page.url()).searchParams.get("pipeline")).toBe(pipelineId);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(pipelineSelector).toHaveText("Retail partnerships");

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Manage pipeline", exact: true }).click();
  dialog = page.getByRole("dialog", { name: "Manage pipeline" });
  await dialog.getByRole("button", { name: "Remove stage Discovery" }).click();
  const rejected = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith(`/crm/pipelines/${pipelineId}`) &&
      response.request().method() === "PATCH"
  );
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  const rejection = await rejected;
  expect(rejection.status()).toBe(409);
  expect(await rejection.json()).toMatchObject({ code: "Crm:PipelineDestinationRequired" });
  await expect(dialog.getByRole("alert")).toContainText("Choose an open destination stage");
  const destination = dialog.getByLabel("Move deals from removed stages to");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).scrollIntoViewIfNeeded();
  const mobileShot = testInfo.outputPath("mobile-stage-retirement.png");
  await page.screenshot({ path: mobileShot });
  await testInfo.attach("mobile-stage-retirement", { path: mobileShot, contentType: "image/png" });
  await selectCrmOption(page, destination, "Review");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Canal Books renewal")).toBeVisible();

  await page.getByTestId("crm-deals-view-board").click();
  await expect(page.getByTestId(`crm-board-column-${deal.stageId}`)).toHaveCount(0);
  const updated = await request.get(`${apiUrl}/crm/deals/${deal.id}`, { headers });
  expect(updated.ok()).toBe(true);
  const moved = (await updated.json()) as { pipelineId: string; stageId: string; version: number };
  expect(moved).toMatchObject({ pipelineId, version: deal.version + 1 });
  expect(moved.stageId).not.toBe(deal.stageId);
  await expect(
    page.getByTestId(`crm-board-column-${moved.stageId}`).getByText("Canal Books renewal")
  ).toBeVisible();

  await page.setViewportSize({ width: 1600, height: 900 });
  const wonColumn = page.getByTestId("crm-board-column-won");
  const closeFrom = await handle.boundingBox();
  const closeTo = await wonColumn.boundingBox();
  if (!closeFrom || !closeTo) {
    throw new Error("Missing outcome drag source or destination");
  }
  await page.mouse.move(closeFrom.x + closeFrom.width / 2, closeFrom.y + closeFrom.height / 2);
  await page.mouse.down();
  await page.mouse.move(closeFrom.x + 12, closeFrom.y + 12, { steps: 4 });
  await page.mouse.move(closeTo.x + 24, closeTo.y + 40, { steps: 16 });
  await page.mouse.up();
  const wonDialog = page.getByRole("dialog", { name: "Mark Won", exact: true });
  const cancel = wonDialog.getByRole("button", { name: "Cancel" });
  await expect(cancel).toBeFocused();
  await page.screenshot({
    path: testInfo.outputPath("board-outcome-pointer-desktop.png"),
    animations: "disabled",
  });
  await cancel.click();
  await expect(wonColumn.getByText("Canal Books renewal")).toHaveCount(0);
  await expect.poll(checkMove).toMatchObject({ stageId: moved.stageId, version: moved.version });

  const actions = card.getByRole("button", { name: "Actions", exact: true });
  await expect(actions).toBeFocused();
  await actions.focus();
  await actions.press("Enter");
  await page.getByRole("menuitem", { name: "Edit Deal", exact: true }).click();
  await card
    .getByRole("button", { name: "Edit Title for Canal Books renewal", exact: true })
    .click();
  const title = card.getByRole("textbox", { name: "Title", exact: true });
  await page.screenshot({
    path: testInfo.outputPath("board-inline-edit-desktop.png"),
    animations: "disabled",
  });
  await title.fill("Unsaved renewal title");
  await actions.click();
  await expect(page.getByRole("menuitem", { name: "Done", exact: true })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(title).toHaveValue("Unsaved renewal title");
  await title.fill("");
  await card.getByRole("button", { name: "Save", exact: true }).click();
  await expect(card.getByRole("alert")).toBeVisible();
  await title.fill("Canal Books agreement");
  await card.getByRole("button", { name: "Save", exact: true }).click();
  await expect(card.getByText("Canal Books agreement").first()).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await actions.click();
  await page.getByRole("menuitem", { name: "Mark Lost", exact: true }).click();
  const lostDialog = page.getByRole("dialog", { name: "Mark Deal as Lost", exact: true });
  await lostDialog.getByRole("textbox").fill("The buyer chose to postpone");
  await page.screenshot({
    path: testInfo.outputPath("board-outcome-phone.png"),
    animations: "disabled",
  });
  await lostDialog.getByRole("button", { name: "Mark Lost", exact: true }).click();
  await expect.poll(checkMove).toMatchObject({ stageId: "lost", version: moved.version + 2 });
  await expect(
    page.getByTestId("crm-board-column-lost").getByText("Canal Books agreement")
  ).toHaveCount(1);
  await expect(page.getByTestId("crm-board-stage-count-lost")).toHaveText("1");
  await expect(page.getByTestId("crm-deals-board")).toBeFocused();
  const adjacent = page.getByTestId(`crm-deal-kanban-card-${nextDealId}`);
  await adjacent.getByRole("button", { name: "Actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Mark Won", exact: true }).click();
  await wonDialog.getByRole("button", { name: "Mark Won", exact: true }).click();
  await expect(page.getByTestId("crm-board-column-won").getByText("Adjacent deal")).toHaveCount(1);
  await expect(page.getByTestId("crm-board-stage-count-won")).toHaveText("1");
  await expect(page.getByTestId("crm-deals-board")).toBeFocused();
  await expect(page.locator("body")).not.toHaveCSS("pointer-events", "none");
  await selectCrmOption(page, pipelineSelector, "Default pipeline");
  await expect(page.getByText("Existing default deal")).toBeVisible();
  await expect(page.getByText("Canal Books agreement")).toHaveCount(0);
  for (const [locale, wonLabel] of [
    ["de", "Als gewonnen markieren"],
    ["vi", "Đánh dấu Thắng"],
  ]) {
    await page.goto(`/crm/deals?view=board&lang=${locale}`);
    await page.locator(`#deal-board-actions-${legacyId}`).click();
    await page.getByRole("menuitem", { name: wonLabel, exact: true }).click();
    await expect(page.getByRole("dialog", { name: wonLabel, exact: true })).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath(`board-outcome-phone-${locale}.png`),
      animations: "disabled",
    });
    await page.keyboard.press("Escape");
  }
});
