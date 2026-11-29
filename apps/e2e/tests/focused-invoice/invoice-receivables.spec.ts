import { test, expect } from "@playwright/test";
import type {
  InvoiceAction,
  InvoiceDto,
  RecordPaymentInput,
  SendInvoiceInput,
} from "@corely/contracts";
import { invoiceFixture, invoiceTransport } from "./invoice-fixture";

const date = "2026-11-09T10:00:00Z";
const to = "customer@example.invalid";

for (const viewport of [
  { width: 1280, height: 720, label: "desktop" },
  { width: 390, height: 844, label: "mobile" },
]) {
  test(`shows delivery and credit evidence and reviews reminders at ${viewport.label}`, async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(60_000);
    await page.setViewportSize(viewport);
    await invoiceTransport(context);
    let invoice: InvoiceDto = {
      ...invoiceFixture(),
      status: "SENT",
      billToEmail: to,
      issuedAt: date,
      sentAt: date,
      dueDate: "2026-11-10",
      receivablesTimeZone: "Europe/Berlin",
      emailDeliveries: [
        { id: "deliver-1", to, status: "DELIVERED", createdAt: date, updatedAt: date },
      ],
      payments: [{ id: "payment-1", amountCents: 10_000, paidAt: date }],
      totals: { ...invoiceFixture().totals, paidCents: 10_000, dueCents: 25_700 },
    };

    const actions: InvoiceAction[] = [
      {
        key: "record_payment",
        label: "Record payment",
        placement: "primary",
        enabled: true,
        dangerous: false,
      },
      {
        key: "send_reminder",
        label: "Send reminder",
        placement: "overflow",
        enabled: true,
        dangerous: false,
      },
    ];
    const requests: Array<{ path: string; body: unknown }> = [];
    await context.route("**/api/bff/invoices/invoice-1", (route) =>
      route.fulfill({
        json: {
          invoice,
          capabilities: {
            status: { value: "SENT", label: "Sent", tone: "accent" },
            badges: [],
            actions,
            transitions: [],
            editability: { canEditHeader: false, canEditDates: false, canEditLineItems: false },
            audit: { trackChanges: true },
          },
        },
      })
    );
    await context.route("**/api/bff/invoices/invoice-1/{payments,send}", async (route) => {
      const path = new URL(route.request().url()).pathname;
      const body: unknown = route.request().postDataJSON();
      requests.push({ path, body });

      if (path.endsWith("/payments")) {
        const input = body as RecordPaymentInput;
        invoice = {
          ...invoice,
          totals: {
            ...invoice.totals,
            creditedCents: input.amountCents,
            dueCents: invoice.totals.dueCents - input.amountCents,
          },
          credits: [
            {
              id: "credit-1",
              reference: input.creditReference ?? "",
              amountCents: input.amountCents,
              appliedAt: date,
            },
          ],
        };
        await route.fulfill({ json: invoice });
        return;
      }

      const input = body as Omit<SendInvoiceInput, "invoiceId">;
      invoice = {
        ...invoice,
        emailDeliveries: [
          {
            id: "deliver-2",
            to: input.to,
            status: "QUEUED",
            createdAt: date,
            updatedAt: date,
          },
          ...(invoice.emailDeliveries ?? []),
        ],
      };
      await route.fulfill({ json: { deliveryId: "deliver-2", status: "QUEUED" } });
    });

    await page.goto("/invoices/invoice-1?workspaceId=workspace-a");
    const balance = page.getByRole("region", { name: "Balance" });
    const delivery = page.getByRole("region", { name: "Email delivery" });
    await expect(delivery.getByText(/Delivered/)).toBeVisible({ timeout: 25_000 });
    await expect(balance.getByText(/257\.00/)).toBeVisible();

    const record = page.getByRole("button", { name: "Record settlement" });
    await record.focus();
    await page.keyboard.press("Enter");
    const settlement = page.getByRole("dialog", { name: "Record settlement" });
    await settlement.getByRole("combobox", { name: "Settlement type" }).click();
    await page.getByRole("option", { name: "Approved credit" }).click();
    await expect(settlement.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await settlement.getByLabel("Credit document reference").fill("CREDIT-OPS-01");
    await settlement.getByLabel("Amount").fill("25.00");
    await page.screenshot({
      animations: "disabled",
      path: testInfo.outputPath(`invoice-credit-${viewport.label}.png`),
    });
    await settlement.getByRole("button", { name: "Save", exact: true }).click();
    await expect(settlement).toBeHidden();
    await expect(balance.getByText("CREDIT-OPS-01")).toBeVisible();
    await expect(balance.getByText(/232\.00/)).toBeVisible();
    expect(requests[0].body).toMatchObject({
      amountCents: 2_500,
      creditReference: "CREDIT-OPS-01",
      idempotencyKey: expect.any(String),
    });
    await page.screenshot({
      animations: "disabled",
      path: testInfo.outputPath(`invoice-receivables-${viewport.label}.png`),
    });

    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Send reminder" }).click();
    const review = page.getByRole("dialog", { name: "Review payment reminder" });
    await expect(review.getByLabel("Recipient", { exact: true })).toHaveValue(to);
    await expect(review.getByLabel("Message")).toHaveValue(/232\.00/);
    expect(requests).toHaveLength(1);
    if (viewport.label === "desktop") {
      await review.getByLabel("Message").fill("Reviewed the earlier balance");
      invoice = { ...invoice, totals: { ...invoice.totals, paidCents: 11_000, dueCents: 22_200 } };
      await review.getByRole("button", { name: "Send Email", exact: true }).click();
      await expect(
        page.getByText("The invoice changed. Review the current balance before sending a reminder.")
      ).toBeVisible();
      await expect(review.getByLabel("Message")).toHaveValue(/222\.00/);
      expect(requests).toHaveLength(1);
      await page.screenshot({
        animations: "disabled",
        path: testInfo.outputPath("invoice-reminder-refresh-desktop.png"),
      });
    }
    const reviewedDueCents = invoice.totals.dueCents;
    await review.getByLabel("Message").fill("Reviewed payment reminder");
    await page.screenshot({
      animations: "disabled",
      path: testInfo.outputPath(`invoice-reminder-${viewport.label}.png`),
    });
    await review.getByRole("button", { name: "Send Email", exact: true }).click();
    await expect(review).toBeHidden();
    await expect(delivery.getByText(/Queued/)).toBeVisible();
    expect(requests).toHaveLength(2);
    expect(requests[1].body).toMatchObject({
      reminderDueCents: reviewedDueCents,
      message: "Reviewed payment reminder",
    });
  });
}
