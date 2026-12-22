import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
const api = process.env.API_URL ?? "http://localhost:3000";
test("approves scoped mail access, reviews messages without live delivery, and manages private branded meetings", async ({
  page,
  request,
  testData,
  hostAdminData,
}, info) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  const login = await request.post(api + "/auth/login", {
    data: { email: hostAdminData.user.email, password: hostAdminData.user.password },
  });
  expect(login.ok()).toBe(true);
  const host = (await login.json()) as { accessToken: string };
  expect(
    (
      await request.patch(api + "/platform/tenants/" + testData.tenant.id + "/apps/crm", {
        headers: { Authorization: "Bearer " + host.accessToken },
        data: { enabled: true },
      })
    ).ok()
  ).toBe(true);
  await page.goto("/auth/login?tenant=" + testData.tenant.id);
  await page.locator(selectors.auth.loginEmailInput).fill(testData.user.email);
  await page.locator(selectors.auth.loginPasswordInput).fill(testData.user.password);
  await page.locator(selectors.auth.loginSubmitButton).click();
  await page.waitForURL("**/dashboard");
  const headers = await page.evaluate(() => ({
    Authorization: "Bearer " + localStorage.getItem("accessToken"),
    "X-Workspace-Id": localStorage.getItem("corely-active-workspace") ?? "",
  }));
  await page.evaluate(() =>
    localStorage.setItem(
      "Corely One ERP-theme",
      JSON.stringify({ state: { theme: "light", resolvedTheme: "light" }, version: 0 })
    )
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 390, height: 844 });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const accessible = /\/crm\/mailboxes\/accessible(?:\?|$)/;
  await page.route(
    accessible,
    async (route) => {
      await gate;
      await route.continue();
    },
    { times: 1 }
  );
  await page.goto("/crm/mail?lang=en");
  try {
    await expect(page.getByRole("status").filter({ hasText: "Loading" })).toBeVisible({
      timeout: 20_000,
    });
    await page.screenshot({
      path: info.outputPath("mail-loading-light-phone.png"),
      animations: "disabled",
    });
  } finally {
    release();
  }
  await expect(page.getByText("No approved mailbox", { exact: true })).toBeVisible();
  await page.unroute(accessible);
  await page.screenshot({
    path: info.outputPath("mail-empty-light-phone.png"),
    animations: "disabled",
  });
  await page.goto("/crm/settings/email?lang=en");
  await expect(page.getByRole("heading", { name: "CRM Email Settings", exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.locator("#mail-from")).toHaveValue("");
  await page.locator("#mail-name").fill("Synthetic CRM Mail");
  await page.locator("#mail-from").fill("sales@example.test");
  await page.locator("#mail-secret").fill("synthetic-no-delivery-key");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("#mail-secret")).toHaveValue("");
  await page.getByRole("button", { name: "Check configuration", exact: true }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Configuration checked locally" })
  ).toBeVisible();
  await page.getByRole("button", { name: "Add mailbox for this sender", exact: true }).click();
  await expect(
    page.getByText("The connection requires renewed approval.", { exact: true })
  ).toBeVisible();
  await page.getByLabel("Enable approved mailbox access", { exact: true }).check();
  await page
    .getByLabel("Allow explicitly approved sharing with CRM records", { exact: true })
    .check();
  await page
    .getByLabel("I am authorized to approve these mailbox permissions.", { exact: true })
    .check();
  await page.getByRole("button", { name: "Save mailbox access", exact: true }).click();
  await expect(page.getByText("Mailbox access is enabled.", { exact: true })).toBeVisible();
  await page.screenshot({
    path: info.outputPath("mail-consent-light-phone.png"),
    animations: "disabled",
  });
  await page.goto("/crm/mail?lang=en");
  await expect(page.getByRole("heading", { name: "New email", exact: true })).toBeVisible();
  const checkedBoxes = await request.get(api + "/crm/mailboxes/accessible", { headers });
  const checkedKinds = (await checkedBoxes.json()) as { items: { providerKind: string }[] };
  expect(checkedKinds.items.map((row) => row.providerKind)).toEqual(["resend"]);
  await expect(page.getByRole("button", { name: "Sync messages", exact: true })).not.toBeVisible();
  await page.locator("#mail-to").fill("customer@example.test");
  await page.locator("#mail-subject").fill("Reviewed message");
  await page.locator("#mail-body").fill("Synthetic content, never delivered.");
  const reviewResponse = page.waitForResponse(
    (response) => /\/review$/.test(response.url()) && response.request().method() === "POST"
  );
  await page.getByRole("button", { name: "Review email", exact: true }).click();
  const approvedReview = await reviewResponse;
  const receipt = (await approvedReview.json()) as Record<string, unknown>;
  const originalDraft = approvedReview.request().postDataJSON() as { idempotencyKey: string };
  await page.route(/\/crm\/mailboxes\/[^/]+\/delivery-status$/, (route) =>
    route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        ...receipt,
        state: "UNCERTAIN",
        version: 3,
        attempts: 1,
        canRetry: true,
      }),
    })
  );
  const review = page.getByRole("dialog");
  await expect(review.getByText("Ready for approval", { exact: true })).toBeVisible();
  await expect(
    review.getByText("Synthetic content, never delivered.", { exact: true })
  ).toBeVisible();
  expect(await review.evaluate((element) => getComputedStyle(element).animationName)).toBe("none");
  await page.screenshot({
    path: info.outputPath("mail-review-light-phone.png"),
    animations: "disabled",
  });
  let intercepted = 0;
  await page.route(/\/crm\/mailboxes\/[^/]+\/send$/, async (route) => {
    intercepted++;
    expect((route.request().postDataJSON() as { idempotencyKey: string }).idempotencyKey).toBe(
      originalDraft.idempotencyKey
    );
    await route.fulfill({
      status: 409,
      contentType: "application/problem+json",
      body: JSON.stringify({
        status: 409,
        title: "Synthetic uncertainty",
        detail: "Synthetic provider outcome is uncertain; no provider was called.",
      }),
    });
  });
  await review.getByRole("button", { name: "Approve and send", exact: true }).click();
  await expect(review.getByRole("alert")).toBeVisible();
  await expect(review.getByRole("button", { name: "Refresh status", exact: true })).toBeEnabled();
  await expect(review.getByText("Outcome uncertain", { exact: true })).toBeVisible();
  await expect(
    review.getByRole("button", { name: "Retry this attempt", exact: true })
  ).toBeEnabled();
  expect(intercepted).toBe(1);
  await page.screenshot({
    path: info.outputPath("mail-error-light-phone.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await expect(review).not.toBeVisible();
  const leadResponse = await request.post(api + "/crm/leads", {
    headers,
    data: { companyName: "Calendar Lead" },
  });
  expect(leadResponse.ok()).toBe(true);
  const lead = (await leadResponse.json()) as { lead: { id: string } };
  await page.goto("/crm/calendar?lang=en");
  await expect(page.getByRole("heading", { name: "Calendar", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "New meeting", exact: true }).click();
  const editor = page.getByRole("dialog");
  await editor.locator("#meeting-subject").fill("Private planning meeting");
  await editor.getByRole("searchbox", { name: "Search CRM", exact: true }).fill("Calendar Lead");
  await expect(
    editor.getByRole("combobox", { name: "Linked CRM record", exact: true })
  ).toBeEnabled();
  await editor.getByRole("combobox", { name: "Linked CRM record", exact: true }).click();
  await page.getByRole("option", { name: "Calendar Lead", exact: true }).click();
  const date = new Date().toISOString().slice(0, 10);
  await editor.locator("#meeting-start").fill(date + "T10:00");
  await editor.locator("#meeting-end").fill(date + "T11:00");
  await editor.locator("#meeting-location").fill("Private room");
  await editor.locator("#meeting-attendees").fill("attendee@example.test");
  await editor.locator("#meeting-body").fill("Private notes stay in my calendar.");
  await page.screenshot({
    path: info.outputPath("calendar-editor-light-phone.png"),
    animations: "disabled",
  });
  await editor.getByRole("button", { name: "Save meeting", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Private planning meeting", exact: true })
  ).toBeVisible();
  const range = new URLSearchParams({
    from: date + "T00:00:00.000Z",
    to: new Date(Date.parse(date + "T00:00:00.000Z") + 86400000).toISOString(),
  });
  const meetings = await request.get(api + "/crm/calendar?" + range, { headers });
  expect(meetings.ok()).toBe(true);
  const meeting = (await meetings.json()) as { items: { id: string; version: number }[] };
  const id = meeting.items[0].id;
  const timeline = await request.get(api + "/crm/timeline/lead/" + lead.lead.id, { headers });
  expect(timeline.ok(), await timeline.text()).toBe(true);
  expect(await timeline.text()).toContain("Busy");
  expect(await timeline.text()).not.toContain("Private notes");
  await page.getByRole("button", { name: "Edit meeting", exact: true }).click();
  await page.getByRole("dialog").locator("#meeting-subject").fill("Private revised meeting");
  await page.getByRole("dialog").getByRole("button", { name: "Save meeting", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Private revised meeting", exact: true })
  ).toBeVisible();
  const accessibleBoxes = await request.get(api + "/crm/mailboxes/accessible", { headers });
  expect(accessibleBoxes.ok()).toBe(true);
  const box = (await accessibleBoxes.json()) as { items: { id: string; providerKind: string }[] };
  expect(box.items[0].providerKind).toBe("resend");
  const mailboxId = box.items[0].id;
  const stamp = new Date().toISOString();
  await page.route(/\/crm\/mailboxes\/[^/]+\/messages$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        items: [
          {
            id: "synthetic-preview",
            mailboxId,
            threadId: "synthetic-thread",
            externalMessageId: "synthetic-provider",
            direction: "INBOUND",
            subject: "Incoming proposal",
            from: { email: "sender@example.test" },
            to: [{ email: "sales@example.test" }],
            cc: [],
            bcc: [],
            bodyPreview: "Synthetic selected preview for sharing.",
            createdAt: stamp,
            updatedAt: stamp,
          },
        ],
        hasMore: false,
      }),
    })
  );
  await page.goto("/crm/mail?lang=en");
  await page
    .getByRole("button", { name: "Share with CRM: Incoming proposal", exact: true })
    .click();
  const share = page.getByRole("dialog");
  await expect(share.getByRole("button", { name: "Confirm sharing", exact: true })).toBeDisabled();
  await share.getByRole("searchbox", { name: "Search CRM", exact: true }).fill("Calendar Lead");
  await share.getByRole("combobox", { name: "Linked CRM record", exact: true }).click();
  await page.getByRole("option", { name: "Calendar Lead", exact: true }).click();
  await page.screenshot({
    path: info.outputPath("mail-share-light-phone.png"),
    animations: "disabled",
  });
  await page.route(
    /\/crm\/mailboxes\/[^/]+\/messages\/synthetic-preview\/share$/,
    async (route) => {
      const body = route.request().postDataJSON() as {
        confirmed: boolean;
        target: { type: string; id: string };
      };
      expect(body).toMatchObject({ confirmed: true, target: { type: "lead", id: lead.lead.id } });
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ activityId: "synthetic-shared-activity" }),
      });
    }
  );
  await share.getByRole("button", { name: "Confirm sharing", exact: true }).click();
  await expect(share.getByText("Shared with CRM.", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  for (const theme of ["light", "dark"]) {
    await page.evaluate(
      (theme) =>
        localStorage.setItem(
          "Corely One ERP-theme",
          JSON.stringify({ state: { theme, resolvedTheme: theme }, version: 0 })
        ),
      theme
    );
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(viewport);
      for (const lang of ["en", "de", "vi"]) {
        for (const [kind, path, title] of [
          ["mail", "/crm/mail", { en: "Mailbox", de: "Postfach", vi: "Hộp thư" }],
          [
            "settings",
            "/crm/settings/email",
            { en: "CRM Email Settings", de: "CRM E-Mail-Einstellungen", vi: "Cài đặt Email CRM" },
          ],
          ["calendar", "/crm/calendar", { en: "Calendar", de: "Kalender", vi: "Lịch" }],
        ] as const) {
          await page.goto(path + "?lang=" + lang);
          await expect(
            page.getByRole("heading", { name: title[lang as keyof typeof title], exact: true })
          ).toBeVisible();
          if (kind === "calendar")
            await expect(
              page.getByRole("heading", { name: "Private revised meeting", exact: true })
            ).toBeVisible();
          if (kind === "mail") await expect(page.locator("#mail-to")).toBeVisible();
          if (kind === "settings")
            await expect(page.locator("#mail-from")).toHaveValue("sales@example.test");
          await expect(page.locator("main [role=status].sr-only")).toHaveCount(0);
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
            )
          ).toBe(true);
          await page.screenshot({
            path: info.outputPath(kind + "-" + theme + "-" + lang + "-" + viewport.width + ".png"),
            animations: "disabled",
          });
        }
      }
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/crm/calendar?lang=en");
  await expect(
    page.getByRole("heading", { name: "Private revised meeting", exact: true })
  ).toBeVisible();
  await page.getByRole("button", { name: "Edit meeting", exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({
    path: info.outputPath("calendar-details-dark-phone.png"),
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Edit meeting", exact: true }).click();
  await expect(page.getByRole("dialog").locator("#meeting-start")).toHaveCSS(
    "color-scheme",
    "dark"
  );
  await expect(
    page.getByRole("dialog").getByRole("combobox", { name: "Linked CRM record", exact: true })
  ).toContainText("Calendar Lead");
  await page.screenshot({
    path: info.outputPath("calendar-editor-dark-phone.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Cancel meeting", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByText("Canceled", { exact: true })).toBeVisible();
  await page.screenshot({
    path: info.outputPath("calendar-canceled-dark-phone.png"),
    animations: "disabled",
  });
  expect(id.length).toBeGreaterThan(0);
  const grants = await request.get(api + "/identity/permissions/effective", { headers });
  expect(grants.ok()).toBe(true);
  const currentGrants = (await grants.json()) as Record<string, unknown>;
  await page.route(/\/identity\/permissions\/effective$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ...currentGrants,
        permissions: { allowAll: false, allowed: ["crm.deals.read"], denied: [] },
      }),
    })
  );
  await page.goto("/crm/mail?lang=en");
  await expect(
    page.getByRole("alert").filter({ hasText: "You do not have access to this mail feature." })
  ).toBeVisible();
  await page.screenshot({
    path: info.outputPath("mail-denied-dark-phone.png"),
    animations: "disabled",
  });
});
