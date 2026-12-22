import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
import type { CrmExportJob, LeadDto } from "@corely/contracts";

const apiUrl = process.env.API_URL ?? "http://localhost:3000";

test("moves inquiries through the signed-in Lead board and reconciles stale changes", async ({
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
  const headers = await page.evaluate(() => ({
    Authorization: `Bearer ${localStorage.getItem("accessToken")}`,
    "X-Workspace-Id": localStorage.getItem("corely-active-workspace") ?? "",
  }));
  async function createLead(title: string, companyName: string, email?: string) {
    const response = await request.post(`${apiUrl}/crm/leads`, {
      headers,
      data: { title, companyName, email },
    });
    expect(response.ok()).toBe(true);
    return ((await response.json()) as { lead: LeadDto }).lead;
  }

  // Make New tall enough that column-center collision detection would pick Contacted on pickup.
  for (let index = 0; index < 8; index++) {
    await createLead("Intake inquiry " + (index + 1), "Harbor Studio");
  }
  const renewal = await createLead("Renewal inquiry", "Canal Books");
  const website = await createLead("Website inquiry", "Canal Books", "customer@example.test");
  const taskResponse = await request.post(`${apiUrl}/crm/activities`, {
    headers,
    data: {
      type: "TASK",
      leadId: renewal.id,
      subject: "Call about the renewal",
      dueAt: "2020-01-01T10:00:00Z",
    },
  });
  expect(taskResponse.ok()).toBe(true);
  const task = (await taskResponse.json()) as { id: string };
  const closed = await createLead("Closed inquiry", "Harbor Studio");
  const closing = await request.post(`${apiUrl}/crm/leads/${closed.id}/status`, {
    headers,
    data: { expectedStatus: "NEW", status: "DISQUALIFIED" },
  });
  expect(closing.ok()).toBe(true);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/crm/leads");
  await expect(page.getByTestId("crm-leads-list")).toBeVisible({ timeout: 20000 });
  let releaseSignals = () => {};
  const signalsGate = new Promise<void>((resolve) => {
    releaseSignals = resolve;
  });
  const signalsPath = "**/crm/mailboxes/lead-board-signals";
  await page.route(signalsPath, async (route) => {
    await signalsGate;
    await route.fulfill({ status: 503, json: { title: "Synthetic summary outage" } });
  });
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await expect(page).toHaveURL(/view=board/);
  const column = (status: LeadDto["status"]) => page.getByTestId(`crm-lead-board-column-${status}`);
  const card = (lead: LeadDto) => page.getByTestId(`crm-lead-board-card-${lead.id}`);
  await page.getByRole("checkbox", { name: "Overdue", exact: true }).click();
  await page.getByRole("combobox", { name: "Source", exact: true }).selectOption("MANUAL");
  await expect(page).toHaveURL(/overdue=1/);
  await expect(page).toHaveURL(/source=MANUAL/);
  const paused = page.getByText(
    "Some selected filters are paused while their data is unavailable."
  );
  await expect(paused).toBeVisible();
  await expect(column("NEW").getByRole("link")).toHaveCount(10);
  await page.screenshot({
    path: testInfo.outputPath("lead-follow-ups-loading.png"),
    animations: "disabled",
  });
  releaseSignals();
  await expect(page.getByText("Follow-up and reply data could not be loaded.")).toBeVisible({
    timeout: 20000,
  });
  await expect(column("NEW").getByRole("link")).toHaveCount(10);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: testInfo.outputPath("lead-follow-ups-retry-phone.png"),
    animations: "disabled",
  });
  await page.unroute(signalsPath);
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(paused).toHaveCount(0);
  await expect(card(renewal)).toContainText("Overdue");
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(column("NEW").getByRole("link")).toHaveCount(1);
  await page.screenshot({
    path: testInfo.outputPath("lead-follow-ups-filtered.png"),
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("checkbox", { name: "Overdue", exact: true })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("lead-follow-ups-filtered-phone.png"),
    animations: "disabled",
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await card(renewal).getByRole("link").click();
  await expect(page.getByTestId("crm-lead-detail-page")).toBeVisible({ timeout: 20000 });
  const done = await request.post(`${apiUrl}/crm/activities/${task.id}/complete`, {
    headers,
    data: {},
  });
  expect(done.ok()).toBe(true);
  await page.getByRole("link", { name: "Leads", exact: true }).last().click();
  await expect(page).toHaveURL(/overdue=1/);
  await expect(page).toHaveURL(/source=MANUAL/);
  await expect(column("NEW").getByRole("link")).toHaveCount(0);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(column("NEW").getByRole("link")).toHaveCount(10);
  await expect(card(closed)).toHaveCount(0);
  const actions = card(website);
  const call = actions.getByRole("button", { name: "Log call", exact: true });
  const email = actions.getByRole("button", { name: "Email", exact: true });
  const followUp = actions.getByRole("button", { name: "Schedule follow-up", exact: true });
  const timeline = async () => {
    const response = await request.get(`${apiUrl}/crm/timeline/lead/${website.id}`, { headers });
    expect(response.ok()).toBe(true);
    return ((await response.json()) as { items: { subject: string }[] }).items;
  };
  const mailboxRoute = "**/crm/mailboxes/accessible";
  const reviewRoute = "**/crm/mailboxes/board-mailbox/review";
  const stamp = new Date().toISOString();
  await page.route(mailboxRoute, (route) =>
    route.fulfill({
      json: {
        hasMore: false,
        items: [
          {
            id: "board-mailbox",
            tenantId: testData.tenant.id,
            workspaceId: headers["X-Workspace-Id"],
            integrationConnectionId: "board-connection",
            providerKind: "resend",
            address: "desk@example.test",
            createdAt: stamp,
            updatedAt: stamp,
            canRead: false,
            canSend: true,
          },
          {
            id: "board-alternate-mailbox",
            tenantId: testData.tenant.id,
            workspaceId: headers["X-Workspace-Id"],
            integrationConnectionId: "board-alternate-connection",
            providerKind: "resend",
            address: "alternate@example.test",
            createdAt: stamp,
            updatedAt: stamp,
            canRead: false,
            canSend: true,
          },
        ],
      },
    })
  );
  await page.route(reviewRoute, (route) =>
    route.fulfill({
      json: {
        id: "1".repeat(64),
        state: "PREPARED",
        version: 1,
        providerKind: "resend",
        createdAt: stamp,
        expiresAt: stamp,
        firstAttemptAt: null,
        acceptedAt: null,
        attempts: 0,
        messageId: null,
        canRetry: true,
      },
    })
  );
  await email.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toContainText("Website inquiry");
  await expect(page.locator("#mail-to")).toHaveValue("customer@example.test");
  const mailboxChoice = page.getByRole("dialog").locator("select").first();
  await expect(mailboxChoice).toBeEnabled();
  await page.locator("#mail-subject").fill("Website inquiry follow-up");
  await expect(mailboxChoice).toBeDisabled();
  await page.locator("#mail-body").fill("Checking in on the website inquiry.");
  const emailReview = page.waitForRequest((request) =>
    request.url().endsWith("/board-mailbox/review")
  );
  await page.getByRole("button", { name: "Review email", exact: true }).click();
  expect((await emailReview).postDataJSON()).toMatchObject({
    target: { type: "lead", id: website.id },
    to: ["customer@example.test"],
  });
  await expect(page.getByRole("dialog", { name: "Review email", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Review email", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(email).toBeFocused();

  const sendRoute = "**/crm/mailboxes/board-mailbox/send";
  const statusRoute = "**/crm/mailboxes/board-mailbox/delivery-status";
  await page.route(sendRoute, (route) =>
    route.fulfill({ status: 500, json: { title: "Synthetic recording failure" } })
  );
  await page.route(statusRoute, (route) =>
    route.fulfill({
      json: {
        id: "1".repeat(64),
        state: "ACCEPTED",
        version: 2,
        providerKind: "resend",
        createdAt: stamp,
        expiresAt: stamp,
        firstAttemptAt: stamp,
        acceptedAt: stamp,
        attempts: 1,
        messageId: null,
        canRetry: true,
      },
    })
  );
  await email.click();
  await page.locator("#mail-subject").fill("Synthetic recovery");
  await page.locator("#mail-body").fill("Check recording recovery.");
  await page.getByRole("button", { name: "Review email", exact: true }).click();
  const firstSend = page.waitForRequest((req) => req.url().endsWith("/board-mailbox/send"));
  await page.getByRole("button", { name: "Approve and send", exact: true }).click();
  const sendIntent = (await firstSend).postDataJSON();
  await expect(page.getByRole("button", { name: "Finish recording", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Review email", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "New email", exact: true })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("lead-card-mail-recovery.png"),
    animations: "disabled",
  });
  await page.getByRole("button", { name: "View review and status", exact: true }).click();
  const retrySend = page.waitForResponse((response) =>
    response.url().endsWith("/board-mailbox/send")
  );
  const retryStatus = page.waitForResponse((response) =>
    response.url().endsWith("/board-mailbox/delivery-status")
  );
  await page.getByRole("button", { name: "Finish recording", exact: true }).click();
  expect((await retrySend).request().postDataJSON()).toMatchObject({
    idempotencyKey: sendIntent.idempotencyKey,
  });
  expect((await retryStatus).ok()).toBe(true);
  await expect(page.getByRole("button", { name: "Finish recording", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Review email", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "New message", exact: true }).click();
  await page
    .getByRole("dialog", { name: "New message" })
    .getByRole("button", { name: "Clear and start new", exact: true })
    .click();
  await expect(page.getByRole("dialog", { name: "New message" })).toHaveCount(0);
  await page
    .getByRole("dialog", { name: "New email", exact: true })
    .getByRole("button", { name: "Close", exact: true })
    .first()
    .click();
  await expect(email).toBeFocused();
  await page.unroute(mailboxRoute);
  await page.unroute(reviewRoute);
  await page.unroute(sendRoute);
  await page.unroute(statusRoute);
  await call.click();
  await page.getByRole("textbox", { name: "Call notes" }).fill("Discarded note");
  await page.keyboard.press("Escape");
  await expect(call).toBeFocused();
  expect(await timeline()).toHaveLength(0);

  await call.click();
  let dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("textbox", { name: "Call notes" })).toHaveValue("");
  await dialog
    .getByRole("textbox", { name: "Call notes" })
    .fill("Asked about the pricing timeline.");
  await page.screenshot({
    path: testInfo.outputPath("lead-card-log-call.png"),
    animations: "disabled",
  });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText("Activity created successfully");
  await page.keyboard.press("Escape");
  await expect(call).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await followUp.click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Due date and time").fill("2099-01-02T10:00");
  await page.screenshot({
    path: testInfo.outputPath("lead-card-follow-up-phone.png"),
    animations: "disabled",
  });
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText("Activity created successfully");
  await page.keyboard.press("Escape");
  await expect(followUp).toBeFocused();
  expect((await timeline()).map(({ subject }) => subject).sort()).toEqual([
    "Log call",
    "Schedule follow-up",
  ]);
  await expect(actions).toContainText("2099");
  await page.setViewportSize({ width: 1440, height: 900 });

  const showClosed = page.getByRole("checkbox", { name: "Show closed leads" });
  await showClosed.click();
  await expect(showClosed).toBeChecked();
  await expect(column("DISQUALIFIED").getByRole("link", { name: closed.title! })).toBeVisible();
  await showClosed.click();
  await expect(showClosed).not.toBeChecked();

  const handle = card(website).getByRole("button", { name: "Drag Website inquiry" });
  await handle.focus();
  await page.keyboard.press("Space");
  await expect(handle).toHaveAttribute("aria-pressed", "true");
  await expect(column("NEW")).toHaveClass(/border-primary/);
  await page.keyboard.press("Space");
  await expect(column("NEW").getByTestId(`crm-lead-board-card-${website.id}`)).toBeVisible();
  const afterPickup = await request.get(`${apiUrl}/crm/leads/${website.id}`, { headers });
  expect(afterPickup.ok()).toBe(true);
  expect(await afterPickup.json()).toMatchObject({ status: "NEW" });

  await handle.scrollIntoViewIfNeeded();
  const origin = await handle.boundingBox();
  const destination = await column("CONTACTED").boundingBox();
  if (!origin || !destination)
    throw new Error("Could not locate the lead drag handle and destination");
  await page.mouse.move(origin.x + origin.width / 2, origin.y + origin.height / 2);
  await page.mouse.down();
  await page.mouse.move(destination.x + destination.width / 2, destination.y + 35, { steps: 20 });
  await expect(column("CONTACTED")).toHaveClass(/border-primary/);
  await page.mouse.up();
  await expect(column("CONTACTED").getByRole("link", { name: website.title! })).toBeVisible();
  await expect(column("NEW").getByRole("link", { name: renewal.title! })).toBeVisible();
  await expect(handle).toBeVisible();
  await handle.focus();
  await page.keyboard.press("Space");
  await expect(handle).toHaveAttribute("aria-pressed", "true");
  await expect(column("CONTACTED")).toHaveClass(/border-primary/);
  await page.keyboard.press("ArrowRight");
  await expect(column("CONNECTED")).toHaveClass(/border-primary/);
  await page.keyboard.press("Space");
  await expect(column("CONNECTED").getByRole("link", { name: website.title! })).toBeVisible();
  await expect(handle).toBeVisible();
  await page.reload();
  await expect(page.getByRole("region", { name: "Lead board" })).toBeVisible({ timeout: 20000 });
  await expect(column("CONNECTED").getByRole("link", { name: website.title! })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("lead-board-signed-in-desktop.png"),
    animations: "disabled",
  });

  const statusPath = `/crm/leads/${renewal.id}/status`;
  await page.route(
    `**${statusPath}`,
    async (route) => {
      const otherUpdate = await request.post(apiUrl + statusPath, {
        headers,
        data: { expectedStatus: "NEW", status: "CONTACTED" },
      });
      expect(otherUpdate.ok()).toBe(true);
      await route.continue();
    },
    { times: 1 }
  );
  const staleMove = page.waitForResponse(
    (response) => response.url().endsWith(statusPath) && response.request().method() === "POST"
  );
  await card(renewal).getByLabel("Move to status").selectOption("QUALIFIED");
  expect((await staleMove).status()).toBe(409);
  await expect(column("CONTACTED").getByRole("link", { name: renewal.title! })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText(/status changed/i);

  const autoRefreshUpdate = await request.post(`${apiUrl}/crm/leads/${website.id}/status`, {
    headers,
    data: { expectedStatus: "CONNECTED", status: "QUALIFIED" },
  });
  expect(autoRefreshUpdate.ok()).toBe(true);
  await expect(column("QUALIFIED").getByRole("link", { name: website.title! })).toBeVisible({
    timeout: 40000,
  });

  await card(website).getByRole("link").click();
  await expect(page.getByTestId("crm-lead-detail-page")).toBeVisible();
  await page.getByRole("link", { name: "Leads", exact: true }).last().click();
  await expect(page).toHaveURL(/view=board/);
  await expect(card(website)).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await card(renewal).getByLabel("Move to status").selectOption("QUALIFIED");
  await expect(column("QUALIFIED").getByRole("link", { name: renewal.title! })).toBeAttached();
  await expect(card(renewal).getByLabel("Move to status")).toBeEnabled();
  await card(renewal).scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("lead-board-signed-in-phone.png"),
    animations: "disabled",
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  for (const includeClosed of [false, true]) {
    await page.goto(`/crm/leads?view=board${includeClosed ? "&closed=1" : ""}`);
    await expect(showClosed).toBeVisible({ timeout: 20000 });
    if (includeClosed) {
      await expect(card(closed)).toBeVisible();
    } else {
      await expect(card(closed)).toHaveCount(0);
    }
    await page.getByRole("button", { name: "Export CSV", exact: true }).click();
    const queued = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/crm/exports" &&
        response.request().method() === "POST"
    );
    await page.getByRole("button", { name: "Create export", exact: true }).click();
    const response = await queued;
    expect(response.ok()).toBe(true);
    const job = (await response.json()) as CrmExportJob;
    expect(job.query).toMatchObject({ object: "LEADS", filter: { includeClosed } });
    await expect(page).toHaveURL(new RegExp(`/crm/exports/${job.id}$`));
  }
  for (const [locale, owner, overdue] of [
    ["de", "Verantwortlich", "Überfällig"],
    ["vi", "Người phụ trách", "Quá hạn"],
  ]) {
    await page.goto(`/crm/leads?view=board&lang=${locale}`);
    await expect(page.getByRole("combobox", { name: owner, exact: true })).toBeVisible({
      timeout: 30000,
    });
    const filter = page.getByRole("checkbox", { name: overdue, exact: true });
    await filter.focus();
    await page.keyboard.press("Space");
    await expect(page).toHaveURL(/overdue=1/);
    await expect(column("NEW").getByRole("link")).toHaveCount(0);
  }
});
