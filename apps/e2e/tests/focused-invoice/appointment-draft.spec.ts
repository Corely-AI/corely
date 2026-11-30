import { expect, test } from "@playwright/test";
import { InvoiceAppointmentDraftSchema, type InvoiceAppointmentSource } from "@corely/contracts";
import { invoiceFixture, invoiceTransport } from "./invoice-fixture";

const source: InvoiceAppointmentSource = {
  id: "38cbf83c-06ca-4e04-a25d-4f34f6670253",
  version: "2026-11-27T08:00:00.000Z",
  reference: "OB-0194",
  serviceName: "Repair consultation",
  customerName: "Linden Customer",
  startAt: "2026-11-27T13:00:00.000Z",
  timezone: "Europe/Berlin",
  currency: "EUR",
  bookedPriceCents: 9520,
  alreadyBilled: false,
};

test("reviews a sourced description and saves a separately issued appointment draft", async ({
  context,
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  await invoiceTransport(context);
  const itemId = "appointment-invoice-1";
  const keys: string[] = [];
  await context.route("**/api/bff/invoices/appointment-drafts/sources?**", (route) =>
    route.fulfill({
      json: {
        available: true,
        sources: [source, { ...source, id: "reserved", reference: "OB-0181", alreadyBilled: true }],
      },
    })
  );
  await context.route(`**/api/bff/invoices/appointment-drafts/${source.id}/suggest`, (route) =>
    route.fulfill({
      json: {
        status: "suggested",
        description: "Appointment · Repair consultation",
        source: { id: source.id, version: source.version },
      },
    })
  );
  await context.route(`**/api/bff/invoices/appointment-drafts/${source.id}`, async (route) => {
    const request = route.request();
    expect(request.method()).toBe("POST");
    expect(await request.headerValue("x-workspace-id")).toBe("workspace-a");
    expect(InvoiceAppointmentDraftSchema.parse(request.postDataJSON())).toEqual({
      version: source.version,
      customerPartyId: "customer-1",
      confirmedBillable: true,
      description: "Appointment · Repair consultation",
      netAmountCents: 8000,
    });
    keys.push((await request.headerValue("x-idempotency-key")) ?? "");
    if (keys.length === 1) {
      await route.fulfill({ status: 409, json: {} });
      return;
    }
    await route.fulfill({ json: { invoiceId: itemId } });
  });
  await context.route(`**/api/bff/invoices/${itemId}`, (route) => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({
      json: {
        invoice: {
          ...invoiceFixture(itemId),
          sourceType: "appointment",
          sourceId: source.id,
          lineItems: [
            {
              id: "appointment-line-1",
              description: "Appointment · Repair consultation · 2026-11-27 · OB-0194",
              qty: 1,
              unitPriceCents: 8000,
            },
          ],
          totals: {
            ...invoiceFixture().totals,
            subtotalCents: 8000,
            totalCents: 8000,
            taxCents: 0,
          },
        },
      },
    });
  });

  await page.goto("/invoices/new?workspaceId=workspace-a");
  await page.getByRole("button", { name: "Draft from appointment" }).click();
  const dialog = page.getByRole("dialog", { name: "Draft from appointment" });
  await dialog.getByLabel("Appointment date").fill("2026-11-27");
  const appointment = dialog.getByRole("combobox", { name: "Appointment", exact: true });
  await expect(appointment.locator('option[value="reserved"]')).toBeDisabled();
  await appointment.selectOption(source.id);
  await dialog.getByTestId("invoice-customer-select").click();
  await page.getByTestId("invoice-customer-option-customer-1").click();
  await dialog.getByRole("button", { name: "Suggest wording" }).click();
  await expect(dialog.getByText("Suggested wording from appointment OB-0194")).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Description" })).toHaveValue(
    "Repair consultation"
  );
  await dialog.getByRole("button", { name: "Use suggestion" }).press("Enter");
  await dialog.getByLabel("Agreed charge before tax (EUR)").fill("80,00");
  const save = dialog.getByRole("button", { name: "Create draft" });
  await expect(save).toBeDisabled();
  await dialog.getByRole("checkbox").check();
  await page.screenshot({
    path: testInfo.outputPath("appointment-review-desktop.png"),
    animations: "disabled",
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await save.scrollIntoViewIfNeeded();
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("appointment-review-mobile.png"),
    animations: "disabled",
  });
  await save.press("Enter");
  await expect(dialog.getByRole("alert")).toBeVisible();
  await save.click();
  await expect(page).toHaveURL(new RegExp(`/invoices/${itemId}\\?workspaceId=workspace-a`));
  await expect(page.getByText("The customer and line are linked", { exact: false })).toBeVisible();
  await expect(
    page.getByText("Tax is calculated from the workspace tax settings", { exact: false })
  ).toBeVisible();
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBeTruthy();
  expect(keys[0]).toBe(keys[1]);
});

test("continues to the manual form when booking access is unavailable", async ({
  context,
  page,
}) => {
  await invoiceTransport(context);
  await context.route("**/api/bff/invoices/appointment-drafts/sources?**", (route) =>
    route.fulfill({ json: { available: false, sources: [] } })
  );
  await page.goto("/invoices/new?workspaceId=workspace-a");
  await page.getByRole("button", { name: "Draft from appointment" }).click();
  await expect(page.getByText("Appointment access is unavailable", { exact: false })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("invoice-form")).toBeVisible();
  await expect(page.getByTestId("invoice-customer-select")).toBeEnabled();
});
