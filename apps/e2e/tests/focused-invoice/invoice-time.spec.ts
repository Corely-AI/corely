import { expect, test } from "@playwright/test";
import {
  InvoiceTimeCommandSchema,
  type InvoiceTimePreview,
  type InvoiceTimeState,
} from "@corely/contracts";
import { invoiceFixture, invoiceTransport } from "./invoice-fixture";

test("starts and stops a project timer, corrects the hours, and reviews the monthly draft", async ({
  context,
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  await invoiceTransport(context);
  const project = {
    id: "project-1",
    name: "Website redesign",
    customerPartyId: "customer-1",
    customerName: "Linden Customer",
    hourlyRateCents: 8000,
    currency: "EUR",
  };
  const state: InvoiceTimeState = {
    today: "2026-11-28",
    month: "2026-11",
    projects: [],
    entries: [],
    previews: [],
    timer: null,
    lastProjectId: null,
  };
  const preview: InvoiceTimePreview = {
    customerPartyId: project.customerPartyId,
    customerName: project.customerName,
    currency: project.currency,
    version: "1".repeat(64),
    entryIds: ["entry-1"],
    lines: [
      {
        projectId: project.id,
        name: project.name,
        durationSeconds: 12600,
        hourlyRateCents: 8000,
        subtotalCents: 28000,
      },
    ],
    subtotalCents: 28000,
  };
  await context.route(/\/api\/bff\/invoices\/time\/tracker(?:\?|$)/, async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      await route.fulfill({ json: state });
      return;
    }
    expect(await request.headerValue("x-workspace-id")).toBe("workspace-a");
    expect(await request.headerValue("x-idempotency-key")).toBeTruthy();
    const command = InvoiceTimeCommandSchema.parse(request.postDataJSON());
    switch (command.kind) {
      case "create-project":
        expect(command).toMatchObject({
          name: project.name,
          customerPartyId: project.customerPartyId,
          hourlyRateCents: 8000,
        });
        state.projects = [project];
        await route.fulfill({ json: { projectId: project.id } });
        return;
      case "start":
        expect(command.projectId).toBe(project.id);
        state.timer = {
          id: "entry-1",
          projectId: project.id,
          workDate: state.today,
          startedAt: new Date().toISOString(),
        };
        state.lastProjectId = project.id;
        break;
      case "stop":
        expect(command.timerId).toBe("entry-1");
        state.entries = [
          {
            id: "entry-1",
            projectId: project.id,
            workDate: state.today,
            description: "",
            durationSeconds: 12600,
            invoiceId: null,
            revision: 0,
          },
        ];
        state.timer = null;
        state.previews = [preview];
        break;
      case "edit-entry":
        expect(command).toMatchObject({
          entryId: "entry-1",
          durationSeconds: 8100,
          description: "Homepage concepts",
          revision: 0,
        });
        state.entries = [
          {
            ...state.entries[0],
            durationSeconds: 8100,
            description: "Homepage concepts",
            revision: 1,
          },
        ];
        state.previews = [
          {
            ...preview,
            version: "2".repeat(64),
            lines: [{ ...preview.lines[0], durationSeconds: 8100, subtotalCents: 18000 }],
            subtotalCents: 18000,
          },
        ];
        break;
      case "create-draft":
        expect(command).toMatchObject({
          month: "2026-11",
          customerPartyId: project.customerPartyId,
          currency: "EUR",
          version: "2".repeat(64),
        });
        state.entries = [{ ...state.entries[0], invoiceId: "time-invoice-1", revision: 2 }];
        state.previews = [];
        await route.fulfill({ json: { invoiceId: "time-invoice-1" } });
        return;
      default:
        throw new Error(`Unexpected API command ${command.kind}`);
    }
    await route.fulfill({ json: {} });
  });

  await page.goto("/invoices/time?workspaceId=workspace-a");
  await expect(page.getByRole("heading", { name: "Time", exact: true })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText("No time entries for this month.")).toBeVisible();
  await page.getByRole("button", { name: "New project" }).click();
  const projectForm = page.getByRole("dialog", { name: "New project" });
  await page.getByTestId("invoice-customer-select").click();
  await page.getByTestId("invoice-customer-option-customer-1").click();
  await projectForm.getByLabel("Project name").fill(project.name);
  await projectForm.getByLabel("Hourly rate").fill("80");
  await projectForm.getByRole("button", { name: "New project" }).click();
  await page.getByRole("button", { name: "Start timer", exact: true }).click();
  await expect(page.getByRole("timer")).toBeVisible();
  const stop = page.getByRole("button", { name: "Stop timer", exact: true });
  await expect(stop).toBeEnabled();
  await page.reload();
  await expect(stop).toBeVisible({ timeout: 15_000 });
  await stop.click();
  await expect(page.getByText("€280.00", { exact: true })).toHaveCount(2);
  await page.getByRole("button", { name: "Edit time for Website redesign" }).click();
  const editForm = page.getByRole("dialog", { name: "Edit time" });
  await editForm.getByLabel("Description").fill("Homepage concepts");
  await editForm.getByLabel("Hours", { exact: true }).fill("2");
  await editForm.getByLabel("Minutes", { exact: true }).fill("15");
  await editForm.getByRole("button", { name: "Save", exact: true }).press("Enter");
  await expect(page.getByText("€180.00", { exact: true })).toHaveCount(2);
  await expect(page.getByText("Homepage concepts", { exact: true })).toBeVisible();
  await page.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("invoice-time-preview-desktop.png"),
  });

  await page.setViewportSize({ width: 390, height: 844 });
  const monthDraft = page.getByRole("button", { name: "Create draft invoice" });
  await monthDraft.scrollIntoViewIfNeeded();
  const main = page.locator("main#focused-content");
  expect(await main.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("invoice-time-preview-mobile.png"),
  });
  await monthDraft.click();
  await expect(page).toHaveURL(/\/invoices\/time-invoice-1\?workspaceId=workspace-a/);
});

test("retries manual time after a lost response without saving it twice", async ({
  context,
  page,
}) => {
  await invoiceTransport(context);
  const project = {
    id: "project-retry",
    name: "Brand consultation",
    customerPartyId: "customer-1",
    customerName: "Linden Customer",
    hourlyRateCents: 8000,
    currency: "EUR",
  };
  const state: InvoiceTimeState = {
    today: "2026-11-28",
    month: "2026-11",
    projects: [project],
    entries: [],
    previews: [],
    timer: null,
    lastProjectId: project.id,
  };
  const requestKeys = new Set<string>();
  await context.route(/\/api\/bff\/invoices\/time\/tracker(?:\?|$)/, async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      await route.fulfill({ json: state });
      return;
    }
    const key = await request.headerValue("x-idempotency-key");
    const command = InvoiceTimeCommandSchema.parse(request.postDataJSON());
    if (!key || command.kind !== "add-entry") {
      throw new Error("Expected a manual time command with an idempotency key");
    }
    if (!requestKeys.has(key)) {
      requestKeys.add(key);
      const { projectId, workDate, description, durationSeconds } = command;
      state.entries.push({
        id: `entry-${requestKeys.size}`,
        projectId,
        workDate,
        description,
        durationSeconds,
        revision: 0,
        invoiceId: null,
      });
      if (requestKeys.size === 1) {
        await route.abort("connectionreset");
        return;
      }
    }
    await route.fulfill({ json: {} });
  });

  await page.goto("/invoices/time?workspaceId=workspace-a");
  const addTime = async () => {
    await page.getByRole("button", { name: "Add time" }).click();
    const form = page.getByRole("dialog", { name: "Add time" });
    await form.getByLabel("Description").fill("Planning call");
    await form.getByLabel("Minutes", { exact: true }).fill("15");
    await form.getByRole("button", { name: "Save", exact: true }).click();
    return form;
  };
  const first = await addTime();
  await expect(first.getByRole("alert")).toContainText("Refresh and try again");
  await page.reload();
  const retry = await addTime();
  await expect(retry).toBeHidden();
  await expect(page.getByText("Planning call", { exact: true })).toHaveCount(1);
  expect(requestKeys.size).toBe(1);

  const newEntry = await addTime();
  await expect(newEntry).toBeHidden();
  await expect(page.getByText("Planning call", { exact: true })).toHaveCount(2);
  expect(requestKeys.size).toBe(2);
});

test("keeps billed time fields read-only while saving draft notes", async ({
  context,
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  const fixture = await invoiceTransport(context);
  const draft = {
    ...invoiceFixture("time-invoice-1"),
    sourceType: "time_billing" as const,
    sourceId: "2026-11",
    lineItems: [
      { id: "time-line-1", description: "Brand guide", qty: 7 / 3600, unitPriceCents: 1800 },
    ],
    totals: {
      subtotalCents: 4,
      taxCents: 0,
      discountCents: 0,
      totalCents: 4,
      paidCents: 0,
      dueCents: 4,
    },
  };
  await context.route("**/api/bff/invoices/time-invoice-1", async (route) => {
    if (route.request().method() === "GET") {
      await route.fulfill({ json: { invoice: draft } });
    } else {
      await route.fallback();
    }
  });
  await page.goto("/invoices/time-invoice-1?workspaceId=workspace-a");
  const notice = page.getByText(/customer, currency, and lines come from tracked time/);
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("invoice-customer-select")).toBeDisabled();
  await expect(page.getByTestId("invoice-line-description-0")).not.toBeEditable();
  await expect(page.getByTestId("invoice-line-qty-0")).not.toBeEditable();
  await expect(page.getByTestId("invoice-line-rate-0")).not.toBeEditable();
  await expect(page.getByTestId("add-invoice-line")).toHaveCount(0);
  await expect(page.locator("tbody").getByText("€0.04", { exact: true })).toBeVisible();
  await notice.evaluate((element) => element.scrollIntoView({ block: "start" }));
  await page.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("invoice-time-draft-locked-desktop.png"),
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const main = page.locator("main#focused-content");
  expect(await main.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await notice.evaluate((element) => element.scrollIntoView({ block: "start" }));
  await page.screenshot({
    animations: "disabled",
    path: testInfo.outputPath("invoice-time-draft-locked-mobile.png"),
  });
  await page.getByLabel("Notes", { exact: true }).fill("Reviewed for November");
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page).toHaveURL(/\/invoices\?workspaceId=workspace-a/);
  const patch = fixture.commands.find(({ path }) => path === "/api/bff/invoices/time-invoice-1");
  expect(patch?.body).toMatchObject({ headerPatch: { notes: "Reviewed for November" } });
  expect(patch?.body).not.toHaveProperty("headerPatch.customerPartyId");
  expect(patch?.body).not.toHaveProperty("headerPatch.currency");
  expect(patch?.body).not.toHaveProperty("lineItems");
});
