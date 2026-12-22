import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
import type { LeadDto, LeadReplyPreview } from "@corely/contracts";

const apiUrl = process.env.API_URL ?? "http://localhost:3000";

test("reviews an authorized lead reply without sending and hides a revoked preview", async ({
  page,
  request,
  testData,
  hostAdminData,
}, testInfo) => {
  test.setTimeout(150_000);
  const hostLogin = await request.post(apiUrl + "/auth/login", {
    data: { email: hostAdminData.user.email, password: hostAdminData.user.password },
  });
  expect(hostLogin.ok()).toBe(true);
  const { accessToken } = (await hostLogin.json()) as { accessToken: string };
  const enabled = await request.patch(
    apiUrl + "/platform/tenants/" + testData.tenant.id + "/apps/crm",
    {
      headers: { Authorization: "Bearer " + accessToken },
      data: { enabled: true },
    }
  );
  expect(enabled.ok()).toBe(true);
  await page.goto("/auth/login?tenant=" + encodeURIComponent(testData.tenant.id));
  await page.locator(selectors.auth.loginEmailInput).fill(testData.user.email);
  await page.locator(selectors.auth.loginPasswordInput).fill(testData.user.password);
  await page.locator(selectors.auth.loginSubmitButton).click();
  await page.waitForURL("**/dashboard");
  const headers = await page.evaluate(() => ({
    Authorization: `Bearer ${localStorage.getItem("accessToken")}`,
    "X-Workspace-Id": localStorage.getItem("corely-active-workspace") ?? "",
  }));
  async function createLead(title: string) {
    const response = await request.post(apiUrl + "/crm/leads", {
      headers,
      data: { title, email: "reader@example.test" },
    });
    expect(response.ok()).toBe(true);
    return ((await response.json()) as { lead: LeadDto }).lead;
  }
  const lead = await createLead("Studio renewal");
  const other = await createLead("Separate inquiry");
  const connected = await request.post(apiUrl + "/crm/leads/" + lead.id + "/status", {
    headers,
    data: { expectedStatus: "NEW", status: "CONNECTED" },
  });
  expect(connected.ok()).toBe(true);
  const date = new Date();
  const stamp = date.toISOString();
  const result: LeadReplyPreview = {
    activityId: "reply-activity",
    mailboxId: "reply-mailbox",
    replySubject: "Re: Studio renewal",
    at: stamp,
    retrievedAt: stamp,
    sender: "reader@example.test",
    subject: "Studio renewal",
    summary: "The customer asked to confirm the proposed dates.",
    confidence: 0.88,
    suggestion: "Thanks for checking. I will follow up with the dates.",
    review: { expiresAt: new Date(date.getTime() + 300_000).toISOString(), proof: "a".repeat(64) },
    canReply: true,
  };
  await page.route("**/crm/mailboxes/lead-board-signals", (route) =>
    route.fulfill({
      json: {
        canReadFollowUps: true,
        followUps: [],
        outreach: [{ leadId: lead.id, kind: "reply", at: stamp }],
      },
    })
  );
  let previewCalls = 0;
  let sends = 0;
  let finishes = 0;
  let attemptKey: string | undefined;
  let allowed = true;
  const accepted = {
    id: "1".repeat(64),
    state: "ACCEPTED",
    version: 2,
    providerKind: "google_gmail",
    createdAt: stamp,
    expiresAt: result.review.expiresAt,
    firstAttemptAt: stamp,
    acceptedAt: stamp,
    attempts: 1,
    messageId: null,
    canRetry: true,
  };
  await page.route("**/crm/mailboxes/outreach/" + result.activityId, (route) =>
    route.fulfill({
      json: {
        id: "source-message",
        mailboxId: result.mailboxId,
        threadId: "source-thread",
        externalMessageId: "external-source",
        direction: "INBOUND",
        subject: result.subject,
        from: { email: result.sender },
        to: [],
        cc: [],
        bcc: [],
        bodyPreview: "Original reply: please confirm the dates.",
        createdAt: stamp,
        updatedAt: stamp,
      },
    })
  );
  await page.route("**/crm/mailboxes/lead-reply/*/preview", (route) => {
    previewCalls++;
    expect(route.request().url()).toContain("/lead-reply/" + lead.id);
    return route.fulfill({ json: result });
  });
  await page.route("**/crm/mailboxes/lead-reply/*/verify", (route) =>
    route.fulfill(
      allowed ? { json: { valid: true } } : { status: 403, json: { title: "Access changed" } }
    )
  );
  await page.route("**/crm/mailboxes/reply-mailbox/lead-reply/send", (route) => {
    sends++;
    attemptKey = route.request().postDataJSON().idempotencyKey;
    return route.fulfill({ status: 500, json: { title: "Synthetic recording failure" } });
  });
  await page.route("**/crm/mailboxes/reply-mailbox/delivery-status", (route) => {
    expect(attemptKey).toBeTruthy();
    expect(route.request().postDataJSON()).toEqual({ idempotencyKey: attemptKey });
    return route.fulfill({ json: accepted });
  });
  await page.route("**/crm/mailboxes/reply-mailbox/lead-reply/finish-recording", (route) => {
    finishes++;
    expect(attemptKey).toBeTruthy();
    expect(route.request().postDataJSON()).toMatchObject({
      idempotencyKey: attemptKey,
      leadReplyPreview: result.review,
    });
    return route.fulfill({
      json: { ...accepted, state: "RECORDED", version: 3, messageId: "recorded", canRetry: false },
    });
  });
  await page.route("**/crm/mailboxes/reply-mailbox/lead-reply/review", (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      target: { type: "lead", id: lead.id },
      leadReplyPreview: result.review,
      replyActivityId: result.activityId,
      to: [result.sender],
      text: "Edited reply",
    });
    return route.fulfill({
      json: {
        id: "1".repeat(64),
        state: "PREPARED",
        version: 1,
        providerKind: "google_gmail",
        createdAt: stamp,
        expiresAt: result.review.expiresAt,
        firstAttemptAt: null,
        acceptedAt: null,
        attempts: 0,
        messageId: null,
        canRetry: true,
      },
    });
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  const aiSettings = page.waitForResponse((response) =>
    response.url().endsWith("/crm/ai/settings")
  );
  await page.goto("/crm/leads?view=board&lang=en");
  expect(await (await aiSettings).json()).toMatchObject({ leadReplyAssistEnabled: false });
  const card = page.getByTestId("crm-lead-board-card-" + lead.id);
  const otherCard = page.getByTestId("crm-lead-board-card-" + other.id);
  await expect(card.getByRole("button", { name: "Schedule follow-up" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Review reply", exact: true })).toHaveCount(0);

  await page.route("**/crm/ai/settings", (route) =>
    route.fulfill({ json: { leadReplyAssistEnabled: true, settings: { aiEnabled: true } } })
  );
  for (const [locale, title] of [
    ["de", "Antwort prüfen"],
    ["vi", "Xem phản hồi"],
  ] as const) {
    await page.goto("/crm/leads?view=board&lang=" + locale);
    const action = card.getByRole("button", { name: title, exact: true });
    await action.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: title, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(action).toBeFocused();
  }
  await page.goto("/crm/leads?view=board&lang=en");
  await expect(otherCard).toBeVisible({ timeout: 20_000 });
  await expect(otherCard.getByRole("button", { name: "Review reply", exact: true })).toHaveCount(0);
  await card.getByRole("button", { name: "Review reply", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Review reply", exact: true });
  expect(previewCalls).toBe(0);
  await dialog.getByRole("button", { name: "Generate preview" }).click();
  await expect(dialog.getByText(result.summary)).toBeVisible();
  const source = dialog.getByRole("button", { name: result.subject! });
  const loadedSource = page.waitForResponse((response) =>
    response.url().endsWith("/outreach/" + result.activityId)
  );
  await source.click();
  expect((await loadedSource).ok()).toBe(true);
  await expect(dialog.getByText("Original reply: please confirm the dates.")).toBeVisible();
  await expect(page).toHaveURL(/\/crm\/leads\?view=board/);
  await source.click();
  expect(previewCalls).toBe(1);
  expect(sends).toBe(0);
  await page.screenshot({
    path: testInfo.outputPath("lead-reply-desktop.png"),
    animations: "disabled",
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: testInfo.outputPath("lead-reply-phone.png"),
    animations: "disabled",
  });
  await dialog.getByRole("button", { name: "Edit reply draft" }).click();
  await expect(dialog.locator("#mail-to")).toHaveValue(result.sender);
  await expect(dialog.locator("#mail-body")).toHaveValue(result.suggestion!);
  await dialog.locator("#mail-body").fill("Edited reply");
  await dialog.getByRole("button", { name: "Review email", exact: true }).click();
  const approval = page.getByRole("dialog", { name: "Review email", exact: true });
  await expect(approval.getByRole("button", { name: "Approve and send" })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("lead-reply-approval-phone.png"),
    animations: "disabled",
  });
  expect(sends).toBe(0);
  await approval.getByRole("button", { name: "Approve and send" }).click();
  await expect(approval.getByRole("button", { name: "Finish recording" })).toBeVisible();
  allowed = false;
  await expect(dialog.getByRole("alert").filter({ hasText: "no longer current" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(approval).toBeHidden();
  await expect(dialog.getByText(result.summary)).toHaveCount(0);
  await expect(dialog.getByText("Edited reply")).toHaveCount(0);
  await expect(dialog.locator("#mail-body")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  const recovery = dialog.getByText("Delivery recovery", { exact: true });
  await expect(recovery).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("lead-reply-recovery-phone.png"),
    animations: "disabled",
  });
  await dialog.getByRole("button", { name: "Refresh status" }).click();
  await dialog.getByRole("button", { name: "Finish recording" }).click();
  await expect(dialog.getByRole("status")).toContainText("Accepted and recorded");
  expect(sends).toBe(1);
  expect(finishes).toBe(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(card.getByRole("button", { name: "Schedule follow-up" })).toBeVisible();
});
